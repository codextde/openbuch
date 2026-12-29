import { describe, expect, it } from "vitest";
import { lohnsteuer } from "../lohnsteuer/index.ts";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "./index.ts";

/** Steuerklasse I, kinderlos, evangelisch, Zusatzbeitrag 2,9 %, ohne Umlagen: Merkmale der Musterfälle */
const MUSTER: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: "ev",
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 0 },
  minijob: { rvBefreit: false, pauschsteuer: false },
};
const mitKindern = (kinderUnter25: number) => ({ kinderlosenzuschlag: false, kinderUnter25 });

const eingabe = (stammdaten: LohnStammdaten, mehr: Partial<LohnabrechnungEingabe> = {}): LohnabrechnungEingabe => ({
  jahr: 2026,
  monat: 10,
  stammdaten,
  bundesland: "HB",
  ...mehr,
});

function rechne(e: LohnabrechnungEingabe) {
  const r = lohnabrechnung(e);
  if (!r.ok) throw new Error(r.meldung);
  return r;
}

/**
 * Fünf Musterfälle für zwei Jahre. Lohnsteuer und Soli je Fall mit einer Abfrage am BMF-Steuerrechner bestätigt (28.12.2026,
 * PAP 2026, der vorläufig auch 2027 gilt); Beiträge von Hand gerechnet. Insolvenzgeldumlage ist im Arbeitgeberanteil hier
 * nicht enthalten. Der dritte Fall ist kinderlos über der Bemessungsgrenze: 5.812,50 € × 2,4 % = 139,50 € nach der
 * Beitragstabelle der KKH, einmal gerundet.
 */
describe("Musterfälle", () => {
  const faelle: [string, LohnStammdaten, "HB" | "BY" | "SN", number[], number[], number[]][] = [
    ["3.500 €, I, kinderlos", MUSTER, "HB", [405_50, 0, 36_49], [761_25, 2296_76, 740_25], [771_75, 2286_26, 740_25]],
    [
      "5.000 €, III, zwei Kinder",
      { ...MUSTER, monatsgehalt: 5000_00, steuerklasse: 3, kinderfreibetraege: 2000, pflege: mitKindern(2) },
      "HB",
      [412_83, 0, 3_38],
      [1045_00, 3538_79, 1057_50],
      [1045_00, 3538_79, 1057_50],
    ],
    [
      "9.000 €, I, kinderlos, Kirchensteuer 8 %",
      { ...MUSTER, monatsgehalt: 9000_00 },
      "BY",
      [2212_75, 61_51, 177_02],
      [1543_79, 5004_93, 1508_92],
      [1668_05, 4880_67, 1610_67],
    ],
    ["Midijob 1.500 €, I, kinderlos", { ...MUSTER, monatsgehalt: 1500_00 }, "HB", [9_25, 0, 83], [280_17, 1209_75, 332_01], [281_30, 1208_62, 343_50]],
    [
      "3.500 €, IV, ein Kind, Sachsen",
      { ...MUSTER, steuerklasse: 4, kinderfreibetraege: 1000, pflege: mitKindern(1) },
      "SN",
      [406_50, 0, 26_28],
      [757_75, 2309_47, 722_75],
      [757_75, 2309_47, 722_75],
    ],
  ];
  const alle = faelle.flatMap(([name, s, land, steuern, werte2026, werte2027]) => [
    { name, s, land, steuern, werte: werte2026, jahr: 2026 },
    { name, s, land, steuern, werte: werte2027, jahr: 2027 },
  ]);

  it.each(alle)("$jahr: $name", ({ s, land, steuern, werte, jahr }) => {
    const r = rechne(eingabe(s, { jahr, monat: 1, bundesland: land }));
    expect([r.lohnsteuer, r.soli, r.kirchensteuer]).toEqual(steuern);
    expect([r.sv.arbeitnehmer, r.netto, r.sv.arbeitgeber - r.sv.umlagen.insolvenzgeld]).toEqual(werte);
  });

  it("Midijob 1.500 € im Einzelnen", () => {
    const { sv } = rechne(eingabe({ ...MUSTER, monatsgehalt: 1500_00 }));
    expect(sv.bemessung).toEqual({ kvPv: 1427_03, rvAv: 1427_03, arbeitnehmer: 1284_18 });
    expect([sv.kv, sv.kvZusatz, sv.rv, sv.av, sv.pv]).toEqual([
      { an: 93_75, ag: 114_59 },
      { an: 18_62, ag: 22_76 },
      { an: 119_43, ag: 145_99 },
      { an: 16_69, ag: 20_41 },
      { an: 23_12 + 8_56, ag: 28_26 },
    ]);
  });
});

describe("Stufe C: versicherungspflichtig beschäftigt", () => {
  it("rechnet die Lohnsteuer mit Renten- und Arbeitslosenversicherung und bittet ums Gegenprüfen", () => {
    // BMF: LZZ 2, RE4 4.000 €, StKl I, PVS 1, KVZ 3,1 %, PVA 3 → LSt 533,75 €; vier Kinder unter 25 = drei Abschläge
    const s: LohnStammdaten = { ...MUSTER, monatsgehalt: 4000_00, konfession: null, kv: { art: "gesetzlich", zusatzbeitrag: 310 }, pflege: mitKindern(4) };
    const r = rechne(eingabe(s, { bundesland: "SN" }));
    expect([r.lohnsteuer, r.soli, r.kirchensteuer]).toEqual([533_75, 0, 0]);
    expect(r).toMatchObject({ stufe: "C", gegenpruefen: true, svBrutto: 4000_00, steuerBrutto: 4000_00, svTage: 30 });
    expect(r.hinweise).toEqual([expect.stringMatching(/^Gegenprüfen/)]);
  });

  it("rechnet Freibetrag, Hinzurechnungsbetrag und Faktor aus den ELStAM", () => {
    const basis = { ...MUSTER, konfession: null } as const;
    expect(rechne(eingabe({ ...basis, freibetrag: 300_00 })).lohnsteuer).toBeLessThan(rechne(eingabe(basis)).lohnsteuer);
    expect(rechne(eingabe({ ...basis, hinzurechnung: 300_00 })).lohnsteuer).toBeGreaterThan(rechne(eingabe(basis)).lohnsteuer);
    const faktor = rechne(eingabe({ ...basis, steuerklasse: 4, faktor: 950 }));
    const pap = lohnsteuer(2026, { LZZ: 2, RE4: 3500_00, STKL: 4, KRV: 0, ALV: 0, PKV: 0, KVZ: 290, PVZ: 1, f: 950 });
    expect(pap.ok && pap.LSTLZZ).toBe(faktor.lohnsteuer);
  });

  it("zahlt den Zuschuss zur privaten Versicherung mit dem Netto aus und mindert damit die Vorsorgepauschale", () => {
    const s: LohnStammdaten = {
      ...MUSTER,
      monatsgehalt: 7000_00,
      konfession: null,
      kv: { art: "privat", basisbeitrag: 520_00, arbeitgeberzuschuss: 0, beitragKv: 600_00, beitragPv: 80_00 },
    };
    const r = rechne(eingabe(s));
    expect(r.sv.zuschuss).toEqual({ kv: 300_00, pv: 40_00 });
    expect(r.auszahlung).toBe(r.netto + 340_00);
    const pap = lohnsteuer(2026, { LZZ: 2, RE4: 7000_00, STKL: 1, KRV: 0, ALV: 0, PKV: 1, PKPV: 520_00, PKPVAGZ: 340_00 });
    expect(pap.ok && pap.LSTLZZ).toBe(r.lohnsteuer);
  });

  it("entscheidet den Übergangsbereich nach Gehalt und vertraglichen Sonderzahlungen", () => {
    const s = { ...MUSTER, monatsgehalt: 1900_00 };
    expect(rechne(eingabe(s)).sv.bemessung.arbeitnehmer).not.toBeNull();
    // 1.900 € + 1.900 € / 12 = 2.058,33 € im Monat: kein Midijob
    expect(rechne(eingabe({ ...s, sonderzahlungen: 1900_00 })).sv.bemessung.arbeitnehmer).toBeNull();
    expect(rechne(eingabe({ ...s, uebergangsbereich: false })).sv.bemessung.arbeitnehmer).toBeNull();
    // Ein starker Monat macht aus dem Midijob keine reguläre Beschäftigung, rechnet aber mit vollen Anteilen
    expect(rechne(eingabe(s, { entgelt: 2500_00 })).sv.bemessung).toEqual({ kvPv: 2500_00, rvAv: 2500_00, arbeitnehmer: null });
  });

  it("rechnet 2025 nicht, dafür fehlen die Werte", () => {
    expect(lohnabrechnung(eingabe(MUSTER, { jahr: 2025 }))).toMatchObject({ ok: false, grund: "nicht-hinterlegt" });
  });
});

describe("vorläufige Werte 2027", () => {
  const texte = (s: LohnStammdaten) => rechne(eingabe(s, { jahr: 2027, monat: 1 })).sv.werte!.vorlaeufig.join(" | ");

  it("nennt den Kinderlosenzuschlag und die Pflegegrenze nur, wo sie zählen, den Faktor F gar nicht", () => {
    expect(texte(MUSTER)).toContain("Kinderlose");
    expect(texte(MUSTER)).not.toMatch(/Beitragsbemessungsgrenze|Faktor F/);
    expect(texte({ ...MUSTER, pflege: mitKindern(1) })).not.toContain("Kinderlose");
    expect(texte({ ...MUSTER, monatsgehalt: 6400_00 })).toContain("Beitragsbemessungsgrenze der Pflegeversicherung");
    expect(texte({ ...MUSTER, monatsgehalt: 1500_00 })).not.toContain("Faktor F");
  });
});

describe("Minijob über der Geringfügigkeitsgrenze (§ 8 Abs. 1b SGB IV)", () => {
  const minijob: LohnStammdaten = { ...MUSTER, art: "minijob", monatsgehalt: 600_00, konfession: null, minijob: { rvBefreit: false, pauschsteuer: true } };
  const vertretung = { grund: "Vertretung wegen Krankheit", bisher: 1 };

  it("rechnet bis zum Doppelten als Minijob, wenn der Grund unvorhersehbar war, und hält ihn fest", () => {
    const r = rechne(eingabe(minijob, { entgelt: 1100_00, ueberschreitung: vertretung }));
    expect(r.sv.ueberschreitung).toEqual(vertretung);
    expect(r.sv.kv.ag).toBe(143_00); // 13 %
    expect(r.hinweise).toEqual([expect.stringContaining("2. von höchstens zwei Monaten")]);
  });

  it("lehnt ohne Grund, über dem Doppelten und beim dritten Mal im Zeitjahr ab", () => {
    expect(lohnabrechnung(eingabe(minijob, { entgelt: 1100_00 }))).toMatchObject({ ok: false, grund: "ungueltig" });
    expect(lohnabrechnung(eingabe(minijob, { entgelt: 1206_01, ueberschreitung: vertretung }))).toMatchObject({ ok: false });
    expect(lohnabrechnung(eingabe(minijob, { entgelt: 1100_00, ueberschreitung: { ...vertretung, bisher: 2 } }))).toMatchObject({ ok: false });
  });

  it("lehnt einen Minijob ab, der regelmäßig oder mit den Sonderzahlungen über der Grenze liegt", () => {
    expect(lohnabrechnung(eingabe({ ...minijob, monatsgehalt: 650_00 }, { entgelt: 500_00 }))).toMatchObject({ ok: false, grund: "ungueltig" });
    expect(lohnabrechnung(eingabe({ ...minijob, sonderzahlungen: 600_00 }))).toMatchObject({
      ok: false,
      meldung: expect.stringMatching(/mit den Sonderzahlungen 650,00\s€ im Monat, ein Minijob endet bei 603,00\s€/),
    });
    // 600 € und 36 € im Jahr sind genau 603 €
    expect(lohnabrechnung(eingabe({ ...minijob, sonderzahlungen: 36_00 })).ok).toBe(true);
  });

  it("hält unter der Grenze keinen Grund fest", () => {
    expect(rechne(eingabe(minijob, { ueberschreitung: vertretung })).sv).not.toHaveProperty("ueberschreitung");
  });
});
