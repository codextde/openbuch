import { describe, expect, it } from "vitest";
import { type Jahresstand, lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten, type Vorjahresstand } from "../lohnabrechnung/index.ts";
import { LOHNARTEN, type LohnartKey, lohnposten } from "../lohnarten.ts";
import { lohnsteuerbescheinigung, type LstbAbrechnung } from "../lohnsteuerbescheinigung.ts";
import { lohnNachAustritt } from "./lohn-nach-austritt.ts";

/*
 * Einmaliges nach dem Austritt, im selben Jahr und später. Steuer: R 39b.6 Abs. 3 LStR 2026, § 38a Abs. 1 Satz 3 EStG. Beiträge: § 23a
 * Abs. 2 bis 5 SGB IV. Werte 2026: KV/PV 5.812,50 € im Monat, RV/AV 8.450 €; KV 14,6 %, PV 3,6 %, RV 18,6 %, AV 2,6 %.
 */

const PERSON: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  eintritt: "2024-01-01",
  austritt: "2026-06-30",
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: false },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};
const stand = (monate: number, entgelt: number, mehr: Partial<Jahresstand> = {}): Jahresstand => ({
  ...{ svTage: monate * 30, arbeitslohn: monate * entgelt, freibetrag: 0, hinzurechnung: 0, einmalig: 0 },
  beitragspflichtig: { kv: monate * entgelt, pv: monate * entgelt, rvAv: monate * entgelt },
  ...mehr,
});
const LEER = stand(0, 0);
const VORJAHR: Vorjahresstand = {
  svTage: 300,
  beitragspflichtig: { kv: 55_125_00, pv: 55_125_00, rvAv: 55_125_00 },
  zusatzbeitrag: 290,
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
};

const zahle = (
  key: LohnartKey,
  betrag: number,
  s: Partial<LohnStammdaten>,
  e: Pick<LohnabrechnungEingabe, "jahr" | "monat"> & Partial<LohnabrechnungEingabe>,
) => {
  const p = lohnposten(key, LOHNARTEN[key], { betrag, menge: null, satz: null, bezeichnung: "" }, null);
  if (!p.ok) throw new Error(p.meldung);
  return lohnabrechnung({ bundesland: "HB", jahresstand: LEER, ...e, stammdaten: { ...PERSON, ...s }, posten: [p.posten] });
};
function rechne(...args: Parameters<typeof zahle>) {
  const r = zahle(...args);
  if (!r.ok) throw new Error(r.meldung);
  return r;
}

describe("Beiträge nach dem Austritt im selben Jahr (§ 23a Abs. 2 SGB IV)", () => {
  it("nimmt Zusatzbeitrag und Kinderlosenzuschlag des letzten Arbeitsmonats: 24,50 € und 48,00 € auf 2.000 € statt 31,00 € und 36,00 €", () => {
    // Im Oktober 3,10 % und ein Kind, bis zum Austritt im Juni 2,45 % und kinderlos: 1,225 % und 2,4 % von 2.000 €
    const oktober: Partial<LohnStammdaten> = {
      kv: { art: "gesetzlich", zusatzbeitrag: 310, freiwillig: false },
      pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
    };
    const zugeordnet = { kv: { art: "gesetzlich", zusatzbeitrag: 245, freiwillig: false }, pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 } } as const;
    const { sv } = rechne("praemie", 2000_00, oktober, { jahr: 2026, monat: 10, nachAustritt: 0, jahresstand: stand(6, 3500_00, { zugeordnet }) });
    expect([sv.kvZusatz, sv.pv]).toEqual([
      { an: 24_50, ag: 24_50 },
      { an: 48_00, ag: 36_00 },
    ]);
  });
});

describe("Steuer nach dem Austritt im selben Jahr (R 39b.6 Abs. 3 LStR)", () => {
  const september = { jahr: 2026, monat: 9, jahresstand: stand(6, 3500_00) };

  it("rechnet den Lohn ohne Angabe der Person aufs Jahr hoch: 704 € auf 3.000 € Prämie im September", () => {
    const r = rechne("praemie", 3000_00, {}, september);
    // 6 × 3.500 € und noch einmal dasselbe: 42.000 € im Jahr
    expect(r.lohnsteuer).toBe(704_00);
    expect(r.bestandteile[0]).toMatchObject({ nachAustritt: 21_000_00, steuern: { lohnsteuer: 704_00 } });
    expect(r.hinweise.join(" ")).toContain("ihr Lohn bis Juni 2026 deshalb aufs Jahr hochgerechnet: 21.000,00\u00a0€ dazu");
    // Beiträge bleiben: 21,75 % von 3.000 € und der Anteil des Betriebs mit Insolvenzgeldumlage
    expect([r.sv.arbeitnehmer, r.sv.arbeitgeber]).toEqual([652_50, 639_00]);
  });

  it("nimmt die Angabe der Person, 0 ohne weiteren Lohn, etwa in der Rente (Satz 2 und 4)", () => {
    const r = rechne("praemie", 3000_00, {}, { ...september, nachAustritt: 0 });
    expect(r.lohnsteuer).toBe(526_00);
    expect(r.bestandteile[0]!.nachAustritt).toBe(0);
    expect(r.hinweise.join(" ")).not.toContain("hochgerechnet");
    expect(rechne("praemie", 3000_00, {}, { ...september, nachAustritt: 21_000_00 }).lohnsteuer).toBe(704_00);
  });

  it("rechnet nur laufenden Lohn hoch, nach Tagen zu je 30 im Monat", () => {
    const hoch = (eintritt: string, austritt: string, jahresstand: Jahresstand) =>
      lohnNachAustritt({ jahr: 2026, monat: 12, bundesland: "HB", stammdaten: { ...PERSON, eintritt, austritt }, jahresstand });
    // Januar bis Juni 21.000 € und 2.000 € Urlaubsgeld
    expect(hoch("2024-01-01", "2026-06-30", stand(6, 3500_00, { arbeitslohn: 23_000_00, sonstige: 2000_00 }))).toBe(21_000_00);
    // 1. März bis 10. September sind 190 Tage, es fehlen 110: 19.000 € × 110 / 190
    expect(hoch("2026-03-01", "2026-09-10", stand(0, 0, { arbeitslohn: 19_000_00 }))).toBe(11_000_00);
    expect(hoch("2024-01-01", "2026-02-28", stand(2, 3000_00))).toBe(30_000_00);
    expect(hoch("2024-01-01", "2026-12-31", stand(12, 3000_00))).toBe(0);
  });
});

describe("Zahlung in einem Jahr nach dem Austritt", () => {
  const OKTOBER: Partial<LohnStammdaten> = { monatsgehalt: 5512_50, austritt: "2026-10-31", pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 } };

  it("bis März zum letzten Monat des Vorjahres: Grenzen und Sätze von 2026 (§ 23a Abs. 4 SGB IV)", () => {
    const r = rechne("urlaubsabgeltung", 4000_00, OKTOBER, { jahr: 2027, monat: 2, vorjahr: VORJAHR, nachAustritt: 0 });
    // KV: 10 × 5.812,50 € − 55.125 € = 3.000 €; RV: 84.500 € − 55.125 € lässt alles zu
    expect(r.sv.einmalig).toMatchObject({ kvPv: 3000_00, rvAv: 4000_00, kv: 219_00 + 43_50, pv: 54_00, rv: 372_00, av: 52_00, vorjahr: 2026 });
    // 4.000 € im Jahr bleiben unter dem Grundfreibetrag
    expect(r).toMatchObject({ brutto: 4000_00, steuerBrutto: 4000_00, lohnsteuer: 0, svTage: 0 });
    expect(r.hinweise.join(" ")).toContain("zählt in der Sozialversicherung zum Oktober 2026");
    const mitLohn = rechne("urlaubsabgeltung", 4000_00, OKTOBER, { jahr: 2027, monat: 2, vorjahr: VORJAHR, nachAustritt: 42_000_00 });
    expect(mitLohn.lohnsteuer).toBeGreaterThan(900_00);
  });

  it("ab April und nach mehr als einem Jahr beitragsfrei, versteuert wird trotzdem", () => {
    for (const [austritt, monat] of [
      ["2026-10-31", 4],
      ["2025-10-31", 2],
    ] as const) {
      const r = rechne("urlaubsabgeltung", 4000_00, { ...OKTOBER, austritt }, { jahr: 2027, monat, nachAustritt: 42_000_00 });
      expect(r.sv).toMatchObject({ arbeitnehmer: 0, arbeitgeber: 0, umlagen: { u1: 0, u2: 0, insolvenzgeld: 0 } });
      expect(r.lohnsteuer).toBeGreaterThan(900_00);
      expect(r.auszahlung).toBe(4000_00 - r.lohnsteuer);
      expect(r.bestandteile[0]).toMatchObject({ svPflichtig: false, steuerpflichtig: true });
      expect(r.hinweise.join(" ")).toContain("Beitragsfrei in der Sozialversicherung");
    }
  });

  it("Minijob: bis März die Pauschalen des Vorjahres, ab April beitragsfrei und nach den ELStAM (R 40a.2 LStR)", () => {
    const mini: Partial<LohnStammdaten> = { art: "minijob", monatsgehalt: 500_00, austritt: "2026-12-31", umlagen: { u1: 80, u2: 22 } };
    const februar = rechne("urlaubsabgeltung", 200_00, mini, { jahr: 2027, monat: 2 });
    // 13 % und 15 % vom Betrieb, 3,6 % von der Person, 2 % Pauschsteuer; 2027 wären es 17,5 % zur Krankenversicherung
    expect(februar.sv).toMatchObject({ kv: { an: 0, ag: 26_00 }, rv: { an: 7_20, ag: 30_00 }, pauschsteuer: 4_00, einmalig: { vorjahr: 2026 } });
    expect(februar.lohnsteuer).toBe(0);
    const april = rechne("urlaubsabgeltung", 200_00, mini, { jahr: 2027, monat: 4, nachAustritt: 0 });
    expect(april.sv).toMatchObject({ arbeitnehmer: 0, arbeitgeber: 0, pauschsteuer: 0 });
    expect(april.bestandteile[0]).toMatchObject({ steuerpflichtig: true, pauschalBesteuert: false });
  });

  it("lehnt ab, was andere Regeln hat: kurzfristig bis März und privat Versicherte unter der Grenze", () => {
    const februar = { jahr: 2027, monat: 2, vorjahr: VORJAHR, nachAustritt: 0 };
    const kurzfristig: LohnStammdaten["kurzfristig"] = { berufsmaessig: "nein", landwirtschaft: false, sofort: false };
    expect(
      zahle("urlaubsabgeltung", 200_00, { ...OKTOBER, art: "minijob", monatsgehalt: 1500_00, eintritt: "2026-10-01", kurzfristig }, februar),
    ).toMatchObject({
      ok: false,
      meldung: expect.stringContaining("kurzfristig"),
    });
    const privat: LohnStammdaten["kv"] = { art: "privat", basisbeitrag: 400_00, arbeitgeberzuschuss: 250_00 };
    expect(zahle("urlaubsabgeltung", 4000_00, { ...OKTOBER, kv: privat }, februar)).toMatchObject({ ok: false, grund: "nicht-unterstuetzt" });
  });

  it("bescheinigt den Monat der Zahlung (BMF vom 5.9.2024, BStBl I S. 1255) und je Monat eine eigene", () => {
    const im = (monat: number): LstbAbrechnung => {
      const r = rechne("urlaubsabgeltung", 4000_00, OKTOBER, { jahr: 2027, monat, vorjahr: VORJAHR, nachAustritt: 0 });
      return { ...r, monat, zahltag: `2027-0${monat}-26`, stammdaten: { ...PERSON, ...OKTOBER }, nachAustritt: true };
    };
    const jahr = (abrechnungen: LstbAbrechnung[]) =>
      lohnsteuerbescheinigung({ jahr: 2027, eintritt: PERSON.eintritt, austritt: "2026-10-31", abrechnungen, entwuerfe: [], heute: "2027-05-05" });
    expect(jahr([im(2)])).toMatchObject({
      status: "bereit",
      werte: { von: "2027-02-01", bis: "2027-02-28", bruttoarbeitslohn: 4000_00, rvArbeitnehmer: 372_00, kvArbeitnehmer: 262_50 },
    });
    expect(jahr([im(2), im(4)])).toMatchObject({ status: "nicht-unterstuetzt", meldung: expect.stringContaining("eigene Bescheinigung") });
  });
});
