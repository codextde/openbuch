import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import { lohnBuchung } from "../lohn-buchung.ts";
import { type LohnVorsorge, vorsorgeGrenzen, type VorsorgeAnteil, vorsorgeStand } from "./lohn-vorsorge.ts";
import type { LohnVwl } from "./lohn-vwl.ts";

const PERSON: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 0 },
  minijob: { rvBefreit: false, pauschsteuer: false },
};
const VERTRAG: LohnVorsorge = {
  id: "11111111-1111-4111-8111-111111111111",
  weg: "direktversicherung",
  anbieter: "Muster Leben",
  vertragsnummer: "DV 4711",
  ab: "2026-01-01",
  bis: null,
  abstand: 1,
  umwandlung: 0,
  einmalzahlung: false,
  zuschuss: 1500,
  arbeitgeber: 0,
  foerderung: false,
  beitrag2016: 0,
  ruht: false,
  lastschrift: false,
  iban: "",
  zweck: "",
};
const VWL: LohnVwl = {
  id: "22222222-2222-4222-8222-222222222222",
  institut: "Muster Fonds",
  vertragsnummer: "VL 1",
  ab: "2026-01-01",
  bis: null,
  betrag: 40_00,
  arbeitgeber: 26_59,
  ruht: false,
  lastschrift: false,
  iban: "",
  zweck: "",
};

function rechne(vertrag: Partial<LohnVorsorge>, mehr: Partial<LohnabrechnungEingabe> = {}, person: Partial<LohnStammdaten> = {}) {
  const r = lohnabrechnung({
    ...{ jahr: 2026, monat: 10, bundesland: "HB" },
    ...mehr,
    stammdaten: { ...PERSON, ...person, vorsorge: [{ ...VERTRAG, ...vertrag }] },
  });
  if (!r.ok) throw new Error(r.meldung);
  return r;
}
const ohne = (gehalt: number, mehr: Partial<LohnabrechnungEingabe> = {}, person: Partial<LohnStammdaten> = {}) => {
  const r = lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", ...mehr, stammdaten: { ...PERSON, ...person, monatsgehalt: gehalt } });
  if (!r.ok) throw new Error(r.meldung);
  return r;
};

/** Die Monate eines Jahres nacheinander, jeder mit dem Stand der Monate davor */
function imJahr(jahr: number, vertrag: Partial<LohnVorsorge>, person: Partial<LohnStammdaten> = {}) {
  const anteile: VorsorgeAnteil[] = [];
  for (let monat = 1; monat <= 12; monat++) {
    const stand = vorsorgeStand(anteile.map((vorsorge) => ({ vorsorge })));
    anteile.push(vorsorgeStand(rechne({ ab: `${jahr}-01-01`, ...vertrag }, { jahr, monat, vorsorgeStand: stand }, person).bestandteile));
  }
  return { anteile, summe: vorsorgeStand(anteile.map((vorsorge) => ({ vorsorge }))) };
}

describe("Grenzen der betrieblichen Altersversorgung", () => {
  it("nennt 8 % und 4 % der Beitragsbemessungsgrenze und § 100 EStG", () => {
    expect(vorsorgeGrenzen(2026)).toEqual({
      ...{ steuerfrei: 8112_00, svFrei: 4056_00, mindestbeitrag: 240_00 },
      ...{ gefoerdert: 960_00, foerderbetrag: 288_00, lohnMonat: 2575_00 },
    });
    // BMF-Schreiben vom 16.12.2026, Rn. 32 (8.496 €), Rn. 107 (3.186 €) und Rn. 119 (360 €)
    expect(vorsorgeGrenzen(2027)).toEqual({
      ...{ steuerfrei: 8496_00, svFrei: 4248_00, mindestbeitrag: 240_00 },
      ...{ gefoerdert: 1200_00, foerderbetrag: 360_00, lohnMonat: 3186_00 },
    });
    expect(vorsorgeGrenzen(2025)).toBeNull();
  });
});

describe("Gehaltsumwandlung", () => {
  it("mindert Steuern und Beiträge, der Zuschuss kommt dazu", () => {
    const r = rechne({ umwandlung: 200_00 });
    const vergleich = ohne(2800_00);
    expect([r.brutto, r.steuerBrutto, r.svBrutto]).toEqual([2800_00, 2800_00, 2800_00]);
    expect([r.lohnsteuer, r.sv.arbeitnehmer, r.sv.arbeitgeber, r.auszahlung]).toEqual([
      vergleich.lohnsteuer,
      vergleich.sv.arbeitnehmer,
      vergleich.sv.arbeitgeber,
      vergleich.auszahlung,
    ]);
    expect(r.bestandteile.at(-1)).toMatchObject({
      bezeichnung: "Beitrag Direktversicherung Muster Leben: 200,00\u00a0€ Umwandlung, 30,00\u00a0€ Zuschuss",
      betrag: 230_00,
      dritte: { id: VERTRAG.id, betrag: 230_00 },
      vorsorge: { arbeitgeber: 0, nr63: 230_00, gefoerdert: 0, foerderbetrag: 0, svFrei: 230_00 },
    });
  });

  it("ist ab 4 % beitragspflichtig und über 8 % auch steuerpflichtig", () => {
    // Im Jahr schon 4.000 € beitragsfrei und 8.000 € steuerfrei genutzt: noch 56 € und 112 €
    const vorsorgeStandVorher = { arbeitgeber: 0, nr63: 8000_00, gefoerdert: 0, foerderbetrag: 0, svFrei: 4000_00 };
    const r = rechne({ umwandlung: 300_00, zuschuss: 0 }, { vorsorgeStand: vorsorgeStandVorher });
    expect(r.steuerBrutto).toBe(2700_00 + 188_00);
    expect(r.svBrutto).toBe(2700_00 + 244_00);
    // Ausgezahlt wird nur der Barlohn nach den Abzügen
    expect(r.auszahlung).toBe(2700_00 - r.lohnsteuer - r.soli - r.kirchensteuer - r.sv.arbeitnehmer);
    expect(r.hinweise.join(" ")).toContain("übersteigt 8 %");
  });

  it("wandelt eine Einmalzahlung um: Der laufende Lohn bleibt, die Steuer auf Einmaliges sinkt", () => {
    const mit = (weihnachtsgeld: number): Partial<LohnabrechnungEingabe> => ({
      posten: [{ lohnart: "weihnachtsgeld", bezeichnung: "Weihnachtsgeld", betrag: weihnachtsgeld, steuer: "einmalig", sv: "einmalig", wirkung: "geld" }],
      jahresstand: {
        ...{ svTage: 270, arbeitslohn: 27_000_00, freibetrag: 0, hinzurechnung: 0, einmalig: 0 },
        beitragspflichtig: { kv: 27_000_00, pv: 27_000_00, rvAv: 27_000_00 },
      },
    });
    const einmal = { umwandlung: 1000_00, zuschuss: 0, einmalzahlung: true, abstand: 12, ab: "2026-10-01" } as const;
    const r = rechne(einmal, mit(1500_00));
    const vergleich = ohne(3000_00, mit(500_00));
    expect([r.brutto, r.lohnsteuer, r.sv.arbeitnehmer, r.auszahlung]).toEqual([
      vergleich.brutto,
      vergleich.lohnsteuer,
      vergleich.sv.arbeitnehmer,
      vergleich.auszahlung,
    ]);
    const zuWenig = lohnabrechnung({
      jahr: 2026,
      monat: 10,
      bundesland: "HB",
      ...mit(900_00),
      stammdaten: { ...PERSON, vorsorge: [{ ...VERTRAG, ...einmal }] },
    });
    expect(!zuWenig.ok && zuWenig.meldung).toContain("nur 900,00\u00a0€");
  });

  it("füllt die Grenze zuerst mit dem Beitrag der Firma (Rn. 31)", () => {
    const zwei = [
      { ...VERTRAG, umwandlung: 100_00, zuschuss: 0 },
      { ...VERTRAG, id: "33333333-3333-4333-8333-333333333333", arbeitgeber: 100_00 },
    ];
    const r = lohnabrechnung({
      ...{ jahr: 2026, monat: 10, bundesland: "HB", stammdaten: { ...PERSON, vorsorge: zwei } },
      vorsorgeStand: { arbeitgeber: 0, nr63: 7992_00, gefoerdert: 0, foerderbetrag: 0, svFrei: 0 },
    });
    if (!r.ok) throw new Error(r.meldung);
    expect(r.bestandteile.flatMap((b) => (b.vorsorge ? [b.vorsorge.nr63] : []))).toEqual([20_00, 100_00]);
  });

  it("lehnt ab, was nicht passt", () => {
    const fehler = (person: Partial<LohnStammdaten>, vertrag: Partial<LohnVorsorge>, mehr: Partial<LohnabrechnungEingabe> = {}) => {
      const r = lohnabrechnung({
        jahr: 2026,
        monat: 10,
        bundesland: "HB",
        ...mehr,
        stammdaten: { ...PERSON, ...person, vorsorge: [{ ...VERTRAG, ...vertrag }] },
      });
      return r.ok ? null : r.meldung;
    };
    expect(fehler({ steuerklasse: 6 }, { umwandlung: 100_00 })).toContain("Steuerklasse VI");
    expect(fehler({}, { umwandlung: 3000_00 })).toContain("reicht nicht");
    expect(fehler({}, { umwandlung: 100_00, foerderung: true })).toContain("zusätzlichen Beitrag der Firma");
    // Ausgesetzt oder beendet zählt der Vertrag nicht
    expect(fehler({ steuerklasse: 6 }, { umwandlung: 100_00, ruht: true })).toBeNull();
    expect(fehler({ steuerklasse: 6 }, { umwandlung: 100_00, bis: "2026-09-30" })).toBeNull();
  });

  it("nennt den fehlenden Zuschuss, solange die Firma Beiträge spart", () => {
    expect(rechne({ umwandlung: 100_00, zuschuss: 0 }).hinweise.join(" ")).toContain("§ 1a Abs. 1a BetrAVG");
    expect(rechne({ umwandlung: 100_00 }).hinweise.join(" ")).not.toContain("§ 1a Abs. 1a BetrAVG");
    expect(rechne({ umwandlung: 100_00, zuschuss: 0 }, {}, { monatsgehalt: 9000_00 }).hinweise.join(" ")).not.toContain("§ 1a Abs. 1a BetrAVG");
  });

  it("rechnet beim Gesellschafter-Geschäftsführer nur mit der Grenze der Steuer", () => {
    const ggf = { art: "ggf", monatsgehalt: 6000_00 } as const;
    const r = rechne(
      { arbeitgeber: 600_00 },
      { vorsorgeStand: { arbeitgeber: 5400_00, nr63: 5400_00, gefoerdert: 0, foerderbetrag: 0, svFrei: 5400_00 } },
      ggf,
    );
    expect([r.brutto, r.steuerBrutto, r.svBrutto]).toEqual([6000_00, 6000_00, 0]);
    expect(r.hinweise.join(" ")).toContain("verdeckte Gewinnausschüttung");
  });
});

describe("Förderbetrag nach § 100 EStG, Beispiele aus dem BMF-Schreiben vom 16.12.2026", () => {
  const foerderung = { foerderung: true };

  it("Rn. 120: vierteljährlich 350 € ergeben dreimal 105 € und dann 45 €", () => {
    const { anteile, summe } = imJahr(2027, { ...foerderung, abstand: 3, arbeitgeber: 350_00 });
    expect([0, 3, 6, 9].map((i) => anteile[i]!.foerderbetrag)).toEqual([105_00, 105_00, 105_00, 45_00]);
    // Über 1.200 € hinaus bleibt der Beitrag nach § 3 Nr. 63 EStG steuerfrei (Rn. 144)
    expect(summe).toEqual({ arbeitgeber: 1400_00, gefoerdert: 1200_00, nr63: 200_00, foerderbetrag: 360_00, svFrei: 1400_00 });
  });

  it.each([
    ["Rn. 127", 200_00, 240_00, 40_00, 240_00, 0],
    ["Rn. 128", 200_00, 300_00, 90_00, 300_00, 0],
    ["Rn. 129", 960_00, 1320_00, 360_00, 1200_00, 120_00],
    ["Rn. 130", 1440_00, 1800_00, 360_00, 1200_00, 600_00],
    ["Rn. 132, A", 180_00, 240_00, 60_00, 240_00, 0],
    ["Rn. 132, B", 0, 240_00, 72_00, 240_00, 0],
    ["Rn. 133", 210_00, 300_00, 90_00, 300_00, 0],
  ])("%s: schon 2016 gezahlt, Aufstockung", (_, beitrag2016, arbeitgeber, foerderbetrag, gefoerdert, nr63) => {
    const monatlich = imJahr(2027, { ...foerderung, beitrag2016, arbeitgeber: arbeitgeber / 12 }).summe;
    const jaehrlich = imJahr(2027, { ...foerderung, beitrag2016, arbeitgeber, abstand: 12 }).summe;
    for (const summe of [monatlich, jaehrlich]) expect(summe).toMatchObject({ foerderbetrag, gefoerdert, nr63 });
  });

  it("Rn. 115: 80 € im Monat bringen 24 €, mit 3.208,50 € Lohn nichts mehr", () => {
    const im = (gehalt: number) =>
      vorsorgeStand(rechne({ ...foerderung, ab: "2027-01-01", arbeitgeber: 80_00 }, { jahr: 2027 }, { monatsgehalt: gehalt }).bestandteile);
    expect(im(3100_00)).toMatchObject({ foerderbetrag: 24_00, gefoerdert: 80_00, nr63: 0 });
    expect(im(3186_00)).toMatchObject({ foerderbetrag: 24_00 });
    expect(im(3208_50)).toMatchObject({ foerderbetrag: 0, gefoerdert: 0, nr63: 80_00 });
  });

  it("Rn. 118: steht der Austritt fest und fehlen 240 € im Jahr, gibt es keinen Förderbetrag mehr", () => {
    const vertrag = { ...foerderung, ab: "2027-01-01", arbeitgeber: 30_00 };
    expect(vorsorgeStand(rechne(vertrag, { jahr: 2027, monat: 1 }).bestandteile).foerderbetrag).toBe(9_00);
    const stand = { arbeitgeber: 30_00, nr63: 0, gefoerdert: 30_00, foerderbetrag: 9_00, svFrei: 30_00 };
    const februar = rechne(vertrag, { jahr: 2027, monat: 2, vorsorgeStand: stand }, { austritt: "2027-04-30" });
    expect(vorsorgeStand(februar.bestandteile)).toMatchObject({ foerderbetrag: 0, nr63: 30_00 });
    expect(februar.hinweise.join(" ")).toContain("mindestens nötig sind 240,00\u00a0€");
  });

  it("zählt im Minijob den pauschal besteuerten Lohn", () => {
    const minijob = { art: "minijob", monatsgehalt: 500_00, minijob: { rvBefreit: true, pauschsteuer: true } } as const;
    const r = rechne({ ...foerderung, arbeitgeber: 50_00 }, { monat: 1 }, minijob);
    expect(r.brutto).toBe(500_00);
    expect(vorsorgeStand(r.bestandteile)).toMatchObject({ foerderbetrag: 15_00, svFrei: 50_00 });
  });
});

describe("Regelmäßiges Entgelt", () => {
  it("sinkt um die Umwandlung: aus 2.050 € wird der Übergangsbereich", () => {
    const im = (umwandlung: number) => (umwandlung ? rechne({ umwandlung }, {}, { monatsgehalt: 2050_00 }) : ohne(2050_00)).sv.personengruppe;
    const [mit, vorher] = [rechne({ umwandlung: 100_00 }, {}, { monatsgehalt: 2050_00 }), ohne(2050_00)];
    expect(im(0)).toBe(im(100_00));
    expect(vorher.sv.bemessung.arbeitnehmer).toBeNull();
    expect(mit.sv.bemessung.arbeitnehmer).not.toBeNull();
  });
});

describe("Vermögenswirksame Leistungen", () => {
  const mitVwl = (person: Partial<LohnStammdaten> = {}, vwl: Partial<LohnVwl> = {}) =>
    lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", stammdaten: { ...PERSON, ...person, vwl: [{ ...VWL, ...vwl }] } });

  it("versteuert den Anteil der Firma und überweist den ganzen Betrag aus dem Netto", () => {
    const r = mitVwl();
    if (!r.ok) throw new Error(r.meldung);
    const vergleich = ohne(3026_59);
    expect([r.brutto, r.lohnsteuer, r.sv.arbeitnehmer]).toEqual([3026_59, vergleich.lohnsteuer, vergleich.sv.arbeitnehmer]);
    expect(r.auszahlung).toBe(vergleich.auszahlung - 40_00);
    expect(r.bestandteile.at(-1)).toMatchObject({ lohnart: "vwl", betrag: -40_00, dritte: { id: VWL.id, betrag: 40_00 } });
  });

  it("gibt es nicht für Geschäftsführer der GmbH (§ 1 Abs. 3 Nr. 1 des 5. VermBG)", () => {
    const r = mitVwl({ art: "ggf" });
    expect(!r.ok && r.meldung).toContain("5. VermBG");
    expect(mitVwl({ art: "ggf" }, { ruht: true }).ok).toBe(true);
  });
});

describe("Buchung", () => {
  it.each(["SKR03", "SKR04"] as const)("bucht Beitrag, Förderbetrag und vermögenswirksame Leistungen im %s", (kontenrahmen) => {
    const r = lohnabrechnung({
      ...{ jahr: 2026, monat: 1, bundesland: "HB" },
      stammdaten: { ...PERSON, monatsgehalt: 2400_00, vorsorge: [{ ...VERTRAG, umwandlung: 100_00, arbeitgeber: 50_00, foerderung: true }], vwl: [VWL] },
    });
    if (!r.ok) throw new Error(r.meldung);
    const b = lohnBuchung(
      { art: "beschaeftigt", ...r, svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: r.sv.pauschsteuer },
      kontenrahmen,
      "gmbh",
    );
    if (!b.ok) throw new Error(b.meldung);
    const saldo = Object.fromEntries(b.lines.map((l) => [l.account, l.debit - l.credit]));
    const k = {
      SKR03: { gehalt: "4120", bav: "4165", vwl: "4170", vermoegensbildung: "1750", einbehalt: "1748", steuer: "1741" },
      SKR04: { gehalt: "6020", bav: "6140", vwl: "6080", vermoegensbildung: "3770", einbehalt: "3725", steuer: "3730" },
    }[kontenrahmen];
    expect(saldo).toMatchObject({
      [k.gehalt]: 2300_00,
      // 100 € Umwandlung, 15 € Zuschuss und 50 € der Firma, davon holt sie sich 15 € vom Finanzamt zurück
      [k.bav]: 165_00 - 15_00,
      [k.vwl]: 26_59,
      [k.vermoegensbildung]: -40_00,
      [k.einbehalt]: -165_00,
      [k.steuer]: 15_00 - r.lohnsteuer - r.soli - r.kirchensteuer,
    });
    expect(b.lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });
});
