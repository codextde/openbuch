import { describe, expect, it } from "vitest";
import { gleichmaessigAb, kopiertePlanzeilen, mitHandbetraegen, planBetraege, planVeraenderung } from "./bwa-plan-bearbeiten.ts";
import { planAnsicht, planKostenartenDerZeile } from "./bwa-plan-ansicht.ts";
import { planMonate } from "./bwa-plan.ts";
import { planWerte, type PlanZeile } from "./bwa-plan-zeilen.ts";
import { planwertePosten } from "./liquiditaet-planwerte.ts";

const monate = planMonate({ von: "2027-01-01", bis: "2027-12-31" });
const alle = (betrag: number) => monate.map(() => betrag);
const zeile = (over: Partial<PlanZeile> = {}): PlanZeile => ({
  kostenart: "raum",
  herkunft: "vorjahr",
  herkunftId: null,
  bezeichnung: "",
  basis: alle(10_000),
  betraege: alle(10_000),
  ausgenommen: null,
  ...over,
});
const position = zeile({
  herkunft: "position",
  herkunftId: "0c0f8f0e-0000-4000-8000-000000000001",
  bezeichnung: "6310 Miete",
  basis: null,
  betraege: alle(5_000),
});

describe("Plan von Hand ändern", () => {
  it("nimmt nur Beträge auf, die vom Vorschlag abweichen, und zählt eine Position dazu", () => {
    const zeilen = [zeile(), position];
    expect(planBetraege(zeilen, "raum", monate)).toEqual(alle(15_000));
    const neu = mitHandbetraegen(
      zeilen,
      "raum",
      monate,
      monate.map((_, i) => (i === 2 ? 40_000 : i === 3 ? null : 15_000)),
    );
    expect(neu.at(-1)).toMatchObject({ herkunft: "hand", betraege: monate.map((_, i) => (i === 2 ? 40_000 : null)) });
    expect(planBetraege(neu, "raum", monate)).toEqual(monate.map((_, i) => (i === 2 ? 40_000 : 15_000)));
    expect(planBetraege(neu, "raum", monate, true)).toEqual(alle(15_000));
    // Wieder wie vorgeschlagen: Die Zeile von Hand entfällt
    expect(mitHandbetraegen(neu, "raum", monate, alle(15_000))).toEqual(zeilen);
  });

  it("legt in einem leeren Plan eine Zeile an, 0 € ist ein eigener Betrag, und behält den Steuersatz", () => {
    const neu = mitHandbetraegen([], "kfz", monate, [0, ...alle(100).slice(1)]);
    expect(planWerte(neu, monate).map((w) => w.betrag)).toEqual([0, ...alle(100).slice(1)]);
    const mitSatz = neu.map((z) => ({ ...z, steuersatz: 700 as const }));
    expect(mitHandbetraegen(mitSatz, "kfz", monate, alle(200))).toMatchObject([{ steuersatz: 700, betraege: alle(200) }]);
  });

  it("verteilt gleichmäßig ab einem Monat, auf den Cent", () => {
    expect(gleichmaessigAb(100_000, 12)).toEqual([8334, 8334, 8334, 8334, 8333, 8333, 8333, 8333, 8333, 8333, 8333, 8333]);
    const abJuli = gleichmaessigAb(-1_000, 12, 6);
    expect(abJuli.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(abJuli.reduce((s, b) => s + b, 0)).toBe(-1_000);
  });

  it("zeigt leere Positionen nur auf Wunsch, ohne die nicht planbaren", () => {
    expect(planAnsicht("form43", [], monate).every((z) => z.art !== "zeile")).toBe(true);
    const leer = planAnsicht("form43", [], monate, true).filter((z) => z.art === "zeile");
    expect(leer.length).toBeGreaterThan(8);
    expect(leer.every((z) => planKostenartenDerZeile("form43", z.key).length > 0 && z.jahr === 0)).toBe(true);
    expect(leer.map((z) => z.key)).not.toContain("vorsteuer");
  });

  it("eine Position kommt in der Liquiditätsvorschau zum Geschätzten dazu", () => {
    const posten = planwertePosten({
      jahr: 2027,
      zeilen: [zeile(), position],
      monate,
      gedeckt: [],
      heute: "2027-12-01",
      bundesland: null,
      regeln: () => ({ kleinunternehmer: false, ohneVorsteuerabzug: false }),
    });
    expect(posten.map((p) => p.betrag)).toEqual([15_000]);
  });
});

describe("Plan kopieren", () => {
  it("behält Verträge und ändert Geschätztes, Positionen und Beträge von Hand", () => {
    const vertrag = zeile({ herkunft: "dauerbeleg", herkunftId: "0c0f8f0e-0000-4000-8000-000000000002", basis: null, betraege: alle(50_000) });
    const hand = zeile({
      kostenart: "kfz",
      herkunft: "hand",
      basis: null,
      betraege: [
        100,
        ...alle(0)
          .slice(1)
          .map(() => null),
      ],
    });
    const ziel = planMonate({ von: "2028-01-01", bis: "2028-12-31" });
    const [vorjahr, dauer, eigene, von] = kopiertePlanzeilen([zeile(), vertrag, position, hand], monate, ziel, 1_000);
    expect(vorjahr).toMatchObject({ betraege: alle(11_000), basis: alle(10_000) });
    expect(dauer!.betraege).toEqual(alle(50_000));
    expect(eigene).toMatchObject({ bezeichnung: "6310 Miete", betraege: alle(5_500) });
    expect(von!.betraege).toEqual([
      110,
      ...alle(0)
        .slice(1)
        .map(() => null),
    ]);
  });

  it("aus einem Rumpfjahr: Monate davor sind 0", () => {
    const rumpf = planMonate({ von: "2026-10-01", bis: "2026-12-31" });
    const [kopie] = kopiertePlanzeilen([zeile({ basis: null, betraege: [1, 2, 3] })], rumpf, monate, 0);
    expect(kopie!.betraege).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3]);
  });
});

it("Veränderung zum Jahr davor", () => {
  expect(planVeraenderung(110_000, 100_000)).toBe(1_000);
  expect(planVeraenderung(98_765, 100_000)).toBe(-120);
  expect(planVeraenderung(0, 100_000)).toBeNull();
  expect(planVeraenderung(100, 0)).toBeNull();
  expect(planVeraenderung(-100, 100)).toBeNull();
  expect(planVeraenderung(5_000_000, 100)).toBeNull();
});
