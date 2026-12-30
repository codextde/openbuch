import { describe, expect, it } from "vitest";
import type { Rechtsform } from "../../rechtsform.ts";
import { reiseAbrechnen } from "./abrechnung.ts";
import { auslagenSumme, reiseBericht } from "./bericht.ts";
import type { Reise } from "./reise.ts";
import { einsatzortReihe, kalendertage } from "./verpflegung.ts";

const reise: Reise = {
  ...{ reisender: "mitarbeiter", beginn: "2026-05-04", beginnZeit: "08:00", ende: "2026-05-06", endeZeit: "18:00", uebernachtung: true, unterbrechung: 0 },
  tage: kalendertage("2026-05-04", "2026-05-06").map((datum, i) => ({
    ...{ datum, ort: "", privat: false, nacht: i < 2 ? "beleg" : null },
    mahlzeiten: i === 1 ? { fruehstueck: 0 } : {},
  })),
  einsatzortSeit: null,
  fahrten: [{ datum: "2026-05-04", strecke: "Regensburg – Berlin", km: 500_000, fahrzeug: "pkw" }],
  ausgaben: [{ datum: "2026-05-05", art: "nebenkosten", text: "Parkhaus", betrag: 24_00 }],
};

const belege = [
  { datum: "2026-05-06", text: "Hotel H-1", betrag: 214_00, ausgelegt: true },
  { datum: "2026-05-06", text: "Bahn", betrag: 80_00, ausgelegt: false },
];

describe("Reisekostenabrechnung zum Ablegen", () => {
  const bericht = (angaben = {}) =>
    reiseBericht({
      ...{
        firma: "Muster GmbH",
        rechtsform: "gmbh",
        nummer: "RK-2026-0001",
        storniert: false,
        name: "Alex Beispiel",
        ziel: "Berlin",
        anlass: "Messe",
        notiz: "",
      },
      ...{ reise, abrechnung: reiseAbrechnen(reise), belege, ...angaben },
    });

  it("nennt Anlass, Zeiten, jede Kürzung und zählt nur ausgelegte Belege zur Auszahlung", () => {
    const { titel, kopf, tabellen, unterschriften } = bericht();
    expect(titel).toBe("Reisekostenabrechnung RK-2026-0001");
    expect(Object.fromEntries(kopf)).toMatchObject({ Anlass: "Messe", Beginn: "04.05.2026, 08:00 Uhr", Ende: "06.05.2026, 18:00 Uhr" });
    expect(tabellen[0]!.zeilen[1]!.zellen).toEqual(["05.05.2026", "Deutschland", "Voller Tag (24 Stunden unterwegs)", "Frühstück", 28_00, 5_60, 22_40]);
    // 14 + 22,40 + 14 € Verpflegung, 500 km zu 0,30 €, Parkhaus und das ausgelegte Hotel; die Bahn hat der Betrieb bezahlt
    expect(tabellen.at(-1)!.zeilen.at(-1)!.zellen).toEqual(["Auszahlung", 50_40 + 150_00 + 24_00 + 214_00]);
    expect(unterschriften).toEqual(["Ort, Datum", "Mitarbeiter", "Geprüft"]);
  });

  it("zeigt Entwurf und Storno", () => {
    expect(bericht({ nummer: null }).titel).toContain("Entwurf");
    expect(bericht({ storniert: true }).hinweise[0]).toContain("storniert");
  });

  it("nennt, als wer jemand gereist ist, so wie es zur Rechtsform passt", () => {
    const als = (reisender: Reise["reisender"], rechtsform: Rechtsform) => Object.fromEntries(bericht({ rechtsform, reise: { ...reise, reisender } }).kopf).Als;
    expect([als("inhaber", "ek"), als("inhaber", "kg"), als("gesellschafter", "eg"), als("mitarbeiter", "kg")]).toEqual([
      ...["Inhaber", "Gesellschafter", "Mitglied oder Vorstand", "Mitarbeiter"],
    ]);
    expect(als("gesellschafter", "ug")).toBe("Gesellschafter oder Geschäftsführer");
  });

  it("rechnet nur zusammen, was ausgelegt ist", () => expect(auslagenSumme(belege)).toBe(214_00));
});

describe("Dreimonatsfrist über mehrere Reisen (§ 9 Abs. 4a Satz 7 EStG)", () => {
  const reihe = (...fruehere: [string, string][]) =>
    einsatzortReihe(
      fruehere.map(([beginn, ende]) => ({ beginn, ende })),
      "2026-06-01",
    );

  it("zählt Reisen zusammen, zwischen denen weniger als vier Wochen liegen", () => {
    expect(reihe(["2026-05-18", "2026-05-20"], ["2026-04-27", "2026-04-30"])).toBe("2026-04-27");
    // 28 freie Tage zwischen 3. Mai und 1. Juni: die Frist beginnt neu
    expect(reihe(["2026-04-20", "2026-05-03"])).toBeNull();
    expect(reihe(["2026-04-20", "2026-05-04"])).toBe("2026-04-20");
  });

  it("ohne frühere Reise gibt es keine Frist", () => expect(reihe()).toBeNull());
});
