import { describe, expect, it } from "vitest";
import { LOHNARTEN, type LohnartKey, lohnposten } from "../lohnarten.ts";
import { lohnkirchensteuer, lohnsteuerSonstigerBezug } from "../lohnsteuer/index.ts";
import { altersentlastung, regelaltersgrenze } from "./alter.ts";
import { type Jahresstand, lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "./index.ts";

/*
 * Einmalzahlungen: Steuer nach § 39b Abs. 3 EStG (der Rechenkern steht gegen das BMF in pap-221.test.ts), Beiträge nach § 23a
 * SGB IV mit anteiliger Jahresgrenze. Von Hand gerechnet mit den Werten 2026: KV/PV 5.812,50 €, RV/AV 8.450 € im Monat.
 */

const LENA: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 5500_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: "ev",
  kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: false },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

/** Stand nach `monate` gleichen Monaten */
const stand = (monate: number, entgelt: number, extra: Partial<Jahresstand> = {}): Jahresstand => ({
  svTage: monate * 30,
  arbeitslohn: monate * entgelt,
  freibetrag: 0,
  hinzurechnung: 0,
  beitragspflichtig: { kv: monate * entgelt, pv: monate * entgelt, rvAv: monate * entgelt },
  einmalig: 0,
  ...extra,
});
const posten = (key: LohnartKey, betrag: number) => {
  const p = lohnposten(key, LOHNARTEN[key], { betrag, menge: null, satz: null }, null);
  if (!p.ok) throw new Error(p.meldung);
  return [p.posten];
};
const mit = (stammdaten: LohnStammdaten, monat: number, betrag: number, jahresstand: Jahresstand, extra: Partial<LohnabrechnungEingabe> = {}) =>
  lohnabrechnung({ jahr: 2026, monat, stammdaten, bundesland: "NW", posten: posten("weihnachtsgeld", betrag), jahresstand, ...extra });
function rechne(...args: Parameters<typeof mit>) {
  const r = mit(...args);
  if (!r.ok) throw new Error(r.meldung);
  return r;
}

describe("Beiträge auf eine Einmalzahlung (§ 23a SGB IV)", () => {
  it("bis zur anteiligen Jahresgrenze je Zweig, ohne U1 und U2", () => {
    const r = rechne(LENA, 11, 6000_00, stand(10, 5500_00));
    // KV: 11 × 5.812,50 € − 11 × 5.500 € = 3.437,50 €; RV: 11 × 8.450 € − 60.500 € lässt die ganze Zahlung zu
    expect(r.sv.einmalig).toEqual({ kvPv: 3437_50, rvAv: 6000_00, kv: 250_94 + 49_84, pv: 61_88, rv: 558_00, av: 78_00 });
    expect(r.sv.bemessung).toEqual({ kvPv: 8937_50, rvAv: 11500_00, arbeitnehmer: null });
    expect(r.sv.umlagen).toEqual({ u1: 88_00, u2: 24_20, insolvenzgeld: 17_25 });
    expect(r.bestandteile[1]).toMatchObject({ bezeichnung: "Weihnachtsgeld", betrag: 6000_00, laufend: false, svPflichtig: true, steuerpflichtig: true });
    expect([r.brutto, r.steuerBrutto, r.svBrutto]).toEqual([11500_00, 11500_00, 11500_00]);
    expect(r.hinweise.join(" ")).toContain("3.437,50");
    // Schon gezahlte Einmalzahlungen verbrauchen die Grenze mit
    const zweite = rechne(LENA, 12, 1000_00, stand(11, 5500_00, { beitragspflichtig: { kv: 63937_50, pv: 63937_50, rvAv: 66500_00 } }));
    expect(zweite.sv.einmalig).toMatchObject({ kvPv: 312_50, rvAv: 1000_00 });
  });

  it("lehnt ab, was nach der Märzklausel zum Vorjahr gehört, bei Pflichtversicherten nach der Grenze der KV", () => {
    // Februar: 2 × 5.812,50 € − 11.000 € = 625 €
    expect(rechne(LENA, 2, 625_00, stand(1, 5500_00)).sv.einmalig!.kvPv).toBe(625_00);
    expect(mit(LENA, 2, 625_01, stand(1, 5500_00))).toMatchObject({ ok: false, grund: "nicht-unterstuetzt", meldung: expect.stringContaining("Märzklausel") });
    // Freiwillig Versicherte nach der Grenze der RV; wer im Vorjahr nicht hier war und ab April gibt es die Klausel nicht
    const freiwillig: LohnStammdaten = { ...LENA, kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: true } };
    expect(mit(freiwillig, 2, 5000_00, stand(1, 5500_00)).ok).toBe(true);
    expect(mit(freiwillig, 2, 5900_01, stand(1, 5500_00)).ok).toBe(false);
    expect(rechne({ ...LENA, eintritt: "2026-01-01" }, 2, 5000_00, stand(1, 5500_00)).sv.einmalig!.kvPv).toBe(625_00);
    expect(rechne(LENA, 4, 5000_00, stand(3, 5500_00)).sv.einmalig!.kvPv).toBe(1250_00);
  });

  it("rechnet nach der Märzklausel mit Grenzen, Sätzen und Merkmalen des Vorjahres, wenn dessen Stand bekannt ist", () => {
    const vorjahr = {
      svTage: 360,
      beitragspflichtig: { kv: 66000_00, pv: 66000_00, rvAv: 66000_00 },
      zusatzbeitrag: 250,
      pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
    };
    const r = rechne(LENA, 2, 10000_00, stand(1, 5500_00), { jahr: 2027, vorjahr });
    // Frei blieben 2026: KV 12 × 5.812,50 € − 66.000 € = 3.750 €, RV 12 × 8.450 € − 66.000 € = 35.400 €
    expect(r.sv.einmalig).toMatchObject({ kvPv: 3750_00, rvAv: 10000_00, kv: 273_75 + 46_88, pv: 67_50, rv: 930_00, av: 130_00, vorjahr: 2026 });
    expect(r.hinweise.join(" ")).toContain("Grund 54");
    // Ohne die Klausel zählt sie zum Februar
    expect(rechne(LENA, 2, 500_00, stand(1, 5500_00), { jahr: 2027, vorjahr }).sv.einmalig!.vorjahr).toBeUndefined();
    const midi: LohnStammdaten = { ...LENA, monatsgehalt: 1900_00 };
    expect(mit(midi, 1, 9000_00, stand(0, 0), { jahr: 2027, vorjahr })).toMatchObject({ ok: false, meldung: expect.stringContaining("Übergangsbereich") });
  });

  it("nach dem Austritt nur Einmaliges, im selben Jahr", () => {
    const weg: LohnStammdaten = { ...LENA, austritt: "2026-08-31" };
    const r = rechne(weg, 10, 1000_00, stand(8, 5500_00));
    // 8 × 5.812,50 € − 44.000 € = 2.500 € frei
    expect(r).toMatchObject({ brutto: 1000_00, svTage: 0, steuertage: 0, lohnsteuer: r.bestandteile[0]!.steuern!.lohnsteuer });
    expect(r.sv.einmalig).toMatchObject({ kvPv: 1000_00, rvAv: 1000_00 });
    expect(mit(weg, 10, 1, stand(8, 5500_00), { posten: [] })).toMatchObject({ ok: false, meldung: "Im Oktober 2026 besteht keine Beschäftigung." });
    expect(mit(weg, 2, 1000_00, stand(0, 0), { jahr: 2027 })).toMatchObject({ ok: false, grund: "nicht-unterstuetzt" });
  });

  it("im Übergangsbereich mit dem Entgelt des Monats, U1 und U2 ohne sie (Rundschreiben vom 20.12.2022, Beispiele 26 und 27)", () => {
    const midi: LohnStammdaten = { ...LENA, monatsgehalt: 900_00, sonderzahlungen: 300_00 };
    const ohne = lohnabrechnung({ jahr: 2026, monat: 11, stammdaten: midi, bundesland: "NW" });
    const zusammen = lohnabrechnung({ jahr: 2026, monat: 11, stammdaten: midi, bundesland: "NW", entgelt: 1200_00 });
    const r = rechne(midi, 11, 300_00, stand(10, 900_00));
    if (!ohne.ok || !zusammen.ok) throw new Error("nicht gerechnet");
    expect(r.sv.bemessung).toEqual(zusammen.sv.bemessung);
    expect(r.sv.rv).toEqual(zusammen.sv.rv);
    expect(r.sv.umlagen).toEqual({ ...ohne.sv.umlagen, insolvenzgeld: zusammen.sv.umlagen.insolvenzgeld });
    expect(r.sv.einmalig!.rv).toBe(zusammen.sv.rv.an - ohne.sv.rv.an);
    // 1.900 € + 300 € = 2.200 €: volle Anteile, Umlagen aus 1.900 €
    const oben = rechne({ ...LENA, monatsgehalt: 1900_00, sonderzahlungen: 300_00 }, 11, 300_00, stand(10, 1900_00));
    expect(oben.sv.bemessung).toEqual({ kvPv: 2200_00, rvAv: 2200_00, arbeitnehmer: null });
    expect(oben.sv.umlagen).toEqual({ u1: 30_40, u2: 8_36, insolvenzgeld: 3_30 });
  });

  it("im Minijob mit Pauschalen und ohne U1 und U2; über der Grenze nur mit vereinbarter Sonderzahlung", () => {
    const mini: LohnStammdaten = { ...LENA, art: "minijob", monatsgehalt: 550_00, konfession: null, umlagen: { u1: 80, u2: 22 }, sonderzahlungen: 300_00 };
    const r = rechne(mini, 11, 300_00, stand(10, 550_00));
    expect(r.sv).toMatchObject({ kv: { an: 0, ag: 110_50 }, pauschsteuer: 17_00, umlagen: { u1: 4_40, u2: 1_21, insolvenzgeld: 1_28 } });
    expect(r.bestandteile[1]).toMatchObject({ pauschalBesteuert: true, steuerpflichtig: false });
    expect(mit(mini, 12, 100_00, stand(11, 550_00, { einmalig: 300_00 }))).toMatchObject({ ok: false, grund: "ungueltig" });
    expect(mit(mini, 12, 50_00, stand(11, 550_00, { einmalig: 300_00 })).ok).toBe(true);
  });
});

describe("Steuer auf eine Einmalzahlung (§ 39b Abs. 3 EStG)", () => {
  it("rechnet mit dem voraussichtlichen Jahresarbeitslohn, dem früheren Arbeitgeber und den Freibeträgen des Jahres", () => {
    const ggf: LohnStammdaten = {
      ...LENA,
      art: "ggf",
      monatsgehalt: 6000_00,
      kv: { art: "privat", basisbeitrag: 600_00, arbeitgeberzuschuss: 0 },
      freibetrag: 100_00,
    };
    // Bis Mai 28.000 € (im Februar 4.000 €), dann 7 × 6.000 €; Freibetrag erst seit März
    const jahr = stand(5, 6000_00, { arbeitslohn: 28000_00, freibetrag: 300_00 });
    const r = rechne(ggf, 6, 10000_00, jahr);
    const mitFrueherem = lohnabrechnung({
      jahr: 2026,
      monat: 6,
      stammdaten: ggf,
      bundesland: "NW",
      posten: posten("tantieme", 10000_00),
      vorarbeitgeber: 5000_00,
      jahresstand: { ...jahr, arbeitslohn: 23000_00 },
    });
    expect(mitFrueherem.ok && mitFrueherem.bestandteile[1]).toMatchObject({
      bezeichnung: "Tantieme",
      vorarbeitgeber: 5000_00,
      steuern: r.bestandteile[1]!.steuern,
    });
    const erwartet = lohnsteuerSonstigerBezug(
      2026,
      { LZZ: 2, RE4: 6000_00, STKL: 1, KRV: 1, ALV: 1, PKV: 1, PKPV: 600_00, R: 1, LZZFREIB: 100_00 },
      { SONSTB: 10000_00, SONSTENT: 0, JRE4: 70000_00, JFREIB: 1000_00, JHINZU: 0 },
    );
    if (!erwartet.ok) throw new Error(erwartet.meldung);
    const steuern = { lohnsteuer: erwartet.STS, soli: erwartet.SOLZS, kirchensteuer: lohnkirchensteuer(erwartet.BKS, "NW") };
    expect(r.bestandteile[1]!.steuern).toEqual(steuern);
    const ohne = lohnabrechnung({ jahr: 2026, monat: 6, stammdaten: ggf, bundesland: "NW" });
    expect(ohne.ok && r.lohnsteuer - ohne.lohnsteuer).toBe(steuern.lohnsteuer);
    expect(r.netto).toBe(16000_00 - r.lohnsteuer - r.soli - r.kirchensteuer);
    expect(r.sv.einmalig).toBeUndefined();
  });
});

describe("Alter", () => {
  it("Altersentlastungsbetrag ab dem Jahr nach dem 64. Geburtstag; wer am 1. Januar geboren ist, ein Jahr früher", () => {
    expect(altersentlastung("1962-12-31", 2027)).toEqual({ ALTER1: 1, AJAHR: 2027 });
    expect(altersentlastung("1963-01-01", 2027)).toEqual({ ALTER1: 1, AJAHR: 2027 });
    expect(altersentlastung("1963-01-02", 2027)).toEqual({ ALTER1: 0, AJAHR: 0 });
    const ggf: LohnStammdaten = { ...LENA, art: "ggf" };
    const steuer = (geburtsdatum: string) => {
      const r = lohnabrechnung({ jahr: 2027, monat: 1, stammdaten: ggf, bundesland: "NW", geburtsdatum });
      return r.ok ? r.lohnsteuer : null;
    };
    expect(steuer("1960-05-01")).toBeLessThan(steuer("1970-05-01")!);
  });

  it("Regelaltersgrenze nach Geburtsjahr; Beschäftigte rechnet OpenBuch nur bis zu ihrem Monat", () => {
    expect(["1958-06-15", "1961-02-01", "1964-01-10"].map(regelaltersgrenze)).toEqual(["2024-06-14", "2027-07-31", "2031-01-09"]);
    const im = (monat: number) => lohnabrechnung({ jahr: 2027, monat, stammdaten: LENA, bundesland: "NW", geburtsdatum: "1961-02-01" });
    expect(im(7).ok).toBe(true);
    expect(im(8)).toMatchObject({ ok: false, grund: "nicht-unterstuetzt", meldung: expect.stringContaining("Regelaltersgrenze") });
  });
});
