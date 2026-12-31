import { describe, expect, it } from "vitest";
import { type Abwesenheit, ausfallstunden, ausfalltage } from "../abwesenheit/index.ts";
import type { LohnStammdaten } from "../lohnabrechnung/index.ts";
import { LOHNARTEN, lohnposten, mitFreigrenzen } from "../lohnarten.ts";
import { grundlohnMitZusaetzen, grundlohnZusaetze } from "./lohn-grundlohn.ts";
import { zuschlaegeDerAbwesenheit, zuschlagArt, zuschlagBetrag, zuschlagBezugVor, zuschlagDurchschnitt, zuschlagMonate } from "./lohn-zuschlag-fortzahlung.ts";

const ABWESEND: Abwesenheit = {
  ...{ id: "a", art: "urlaub", von: "2026-10-05", bis: "2026-10-09", halbErster: false, halbLetzter: false },
  ...{ bescheinigungAb: null, folgtAuf: null, arbeitet: false },
};
const OKTOBER = {
  ...{ jahr: 2026, monat: 10, eintritt: "2026-01-01", austritt: null, arbeitszeit: [800, 800, 800, 800, 800, 0, 0] },
  ...{ feiertage: new Map([["2026-10-31", "Reformationstag"]]), fortzahlung: [] },
};

describe("Durchschnitt der Zuschläge", () => {
  const monat = (zuschlaege: number, stunden: number, grundlohn = 20_00) => ({ zuschlaege, stunden, grundlohn });

  it("teilt durch geleistete Stunden und rundet erst am Ende", () => {
    // 850 € in 361 Stunden: 2,3545… € je Stunde, für drei Tage 56,51 €
    const d = zuschlagDurchschnitt("zuschlag_urlaub", [monat(300_00, 120_00), monat(250_00, 121_00), monat(300_00, 120_00)], 20_00)!;
    expect([d.zuschlaege, d.stunden, d.angepasst]).toEqual([850_00, 361_00, false]);
    expect(zuschlagBetrag(24_00, d)).toBe(56_51);
    // Ein Monat ganz ohne Arbeit zählt nicht mit
    expect(zuschlagDurchschnitt("zuschlag_krank", [monat(300_00, 120_00), monat(0, 0)], 20_00)!.jeStunde).toBe(250);
    expect(zuschlagDurchschnitt("zuschlag_krank", [monat(0, 0)], 20_00)).toBeNull();
  });

  it("rechnet eine Lohnerhöhung ein, eine Kürzung im Urlaub nicht (§ 11 Abs. 1 Satz 2 BUrlG)", () => {
    const je = (art: "zuschlag_urlaub" | "zuschlag_verbot", heute: number) => zuschlagDurchschnitt(art, [monat(200_00, 100_00)], heute)!.jeStunde;
    expect([je("zuschlag_urlaub", 22_00), je("zuschlag_urlaub", 18_00)]).toEqual([220, 200]);
    expect([je("zuschlag_verbot", 22_00), je("zuschlag_verbot", 18_00)]).toEqual([220, 180]);
  });

  it("nimmt die drei Monate vor der Abwesenheit, im Beschäftigungsverbot die vor der Schwangerschaft (§ 18 MuSchG)", () => {
    const namen = (tag: string) => zuschlagMonate(tag).map((n) => `${Math.floor(n / 12)}-${(n % 12) + 1}`);
    expect(namen(zuschlagBezugVor("zuschlag_urlaub", "2026-11-01", ABWESEND)!)).toEqual(["2026-9", "2026-8", "2026-7"]);
    expect(namen(zuschlagBezugVor("zuschlag_feiertag", "2027-01-01", null)!)).toEqual(["2026-12", "2026-11", "2026-10"]);
    // 280 Tage vor dem 15.3.2027 ist der 8.6.2026
    const verbot = { von: "2026-11-02", angaben: { termin: "2027-03-15" } };
    expect(zuschlagBezugVor("zuschlag_verbot", "2026-11-01", verbot)).toBe("2026-06-08");
    expect(zuschlagBezugVor("zuschlag_verbot", "2026-11-01", { von: "2026-11-02" })).toBeNull();
  });
});

describe("Tage ohne Arbeit", () => {
  it("ordnet jeden Tag einer Fortzahlung zu; Unbezahltes und bezahlt frei bekommen keine", () => {
    const tage = (art: Abwesenheit["art"]) => ausfalltage({ ...OKTOBER, abwesenheiten: [{ ...ABWESEND, art }] }).tage;
    expect(tage("urlaub")).toHaveLength(5);
    expect(tage("urlaub").map(zuschlagArt)[0]).toBe("zuschlag_urlaub");
    expect(tage("krank").map(zuschlagArt)[0]).toBe("zuschlag_krank");
    expect(tage("beschaeftigungsverbot").map(zuschlagArt)[0]).toBe("zuschlag_verbot");
    expect(tage("sonderurlaub").map(zuschlagArt)[0]).toBeNull();
    expect(tage("unbezahlt").map((t) => [t.art, t.stunden])[0]).toEqual([null, 800]);
    expect(ausfallstunden({ ...OKTOBER, abwesenheiten: [{ ...ABWESEND, art: "unbezahlt" }] })).toEqual({});
  });

  it("teilt die Zeilen einer Abrechnung auf die Abwesenheiten, mit dem Feiertag in der Krankheit", () => {
    const krank = { ...ABWESEND, id: "k", art: "krank" as const, von: "2026-10-01", bis: "2026-10-02" };
    const spaeter = { ...krank, id: "s", von: "2026-10-12", bis: "2026-10-12" };
    const { tage } = ausfalltage({ ...OKTOBER, feiertage: new Map([["2026-10-02", "Ortsfeiertag"]]), abwesenheiten: [krank, spaeter] });
    const zeilen = [
      { lohnart: "zuschlag_krank", betrag: 40_00 },
      { lohnart: "zuschlag_feiertag", betrag: 20_00 },
      { lohnart: "zulage", betrag: 99_00 },
    ];
    expect([zuschlaegeDerAbwesenheit(zeilen, tage, "k"), zuschlaegeDerAbwesenheit(zeilen, tage, "s")]).toEqual([40_00, 20_00]);
  });
});

describe("Grundlohn nach R 3b Abs. 2 LStR und § 3b Abs. 2 Satz 1 EStG ab 2027", () => {
  const vorsorge = [{ id: "v", weg: "direktversicherung", anbieter: "M", ab: "2026-01-01", bis: null, abstand: 1, umwandlung: 100_00, zuschuss: 1500 }].map(
    (v) => ({ ...v, einmalzahlung: false, arbeitgeber: 50_00, foerderung: false, beitrag2016: 0, ruht: false }),
  ) as NonNullable<LohnStammdaten["vorsorge"]>;

  it("zählt Zulagen, Beiträge zur Betriebsrente und vermögenswirksame Leistungen mit, die Umwandlung mindert ihn nicht", () => {
    const vwl = [{ id: "w", institut: "F", ab: "2026-01-01", bis: null, betrag: 40_00, arbeitgeber: 25_00, ruht: false }];
    // 100 € Zulage, 50 € und 15 € Beiträge, 25 € vermögenswirksame Leistungen
    const zusaetze = grundlohnZusaetze({ vorsorge, vwl }, 100_00, 2026, 10);
    expect(zusaetze).toBe(190_00);
    // 40 Stunden in der Woche sind 174 im Monat
    expect(grundlohnMitZusaetzen(20_00, zusaetze, 40_00)).toBe(20_00 + 1_09);
    expect(grundlohnMitZusaetzen(null, zusaetze, 40_00)).toBeNull();
    expect(grundlohnZusaetze({ vorsorge: [{ ...vorsorge[0]!, abstand: 12 }] }, 0, 2026, 10)).toBe(0);
  });

  it("hebt die Grenze des freien Teils, nicht den Zuschlag", () => {
    const posten = (grundlohn: number) => {
      const r = lohnposten("nachtzuschlag", LOHNARTEN.nachtzuschlag, { betrag: null, menge: 10_00, satz: 5_25 }, 20_00, grundlohn);
      if (!r.ok) throw new Error(r.meldung);
      return mitFreigrenzen([r.posten]).posten.map((p) => [p.betrag, p.steuer]);
    };
    expect(posten(20_00)).toEqual([
      [50_00, "frei"],
      [2_50, "laufend"],
    ]);
    expect(posten(21_00)).toEqual([[52_50, "frei"]]);
  });
});
