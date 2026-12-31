import { describe, expect, it } from "vitest";
import { lohnposten, LOHNARTEN } from "../lohnarten.ts";
import { lohnsteuerbescheinigung } from "../lohnsteuerbescheinigung.ts";
import { ausgleichAusschluss, jahresausgleich } from "./jahresausgleich.ts";
import { begrenzteSteuer, type LohnAusland, lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten, nichtrueckkehrGrenze } from "./index.ts";

/*
 * Beträge und Tage aus dem Einführungsschreiben zur Neuregelung der Grenzgängerbesteuerung vom 19.9.1994 (BStBl I S. 683), dort in DM;
 * Zeilen der Lohnsteuerbescheinigung nach dem BMF-Schreiben vom 29.8.2025
 */

const LOHN: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 4500_00,
  eintritt: "2025-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: false },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};
const rechne = (ausland: LohnAusland | null, weiteres: Partial<LohnStammdaten> = {}, eingabe: Partial<LohnabrechnungEingabe> = {}) => {
  const r = lohnabrechnung({ jahr: 2026, monat: 3, bundesland: "BW", stammdaten: { ...LOHN, ...weiteres, ...(ausland ? { ausland } : {}) }, ...eingabe });
  if (!r.ok) throw new Error(r.meldung);
  return r;
};
const posten = (key: "jobticket" | "fahrtkosten" | "weihnachtsgeld", betrag: number) => {
  const p = lohnposten(key, LOHNARTEN[key], { betrag, menge: null, satz: null, bezeichnung: "" }, null);
  if (!p.ok) throw new Error(p.meldung);
  return p.posten;
};

describe("Wohnsitz in Belgien (Art. 2 des Zusatzabkommens vom 5.11.2002, BGBl. 2003 II S. 1615)", () => {
  const BE: LohnAusland = { art: "belgien", staat: "BE" };

  it("mindert die Lohnsteuer um 8 %: 650,16 € × 92 % = 598,14 €", () => {
    const normal = rechne(null);
    const r = rechne(BE);
    expect([normal.lohnsteuer, r.lohnsteuer]).toEqual([650_16, 598_14]);
    expect(r).toMatchObject({ soli: 0, steuerBrutto: 4500_00, sv: normal.sv });
    expect(r.netto - normal.netto).toBe(52_02);
  });

  it("rechnet den Solidaritätszuschlag aus der geminderten Lohnsteuer", () => {
    // Jahressteuer 31.593 € × 92 % = 29.065,56 €; 11,9 % × (29.065,56 − 20.350) = 1.037,15 € unter 5,5 % = 1.598,60 €; ÷ 12 = 86,42 €
    const r = rechne(BE, { monatsgehalt: 10_000_00 });
    expect(rechne(null, { monatsgehalt: 10_000_00 }).lohnsteuer).toBe(2632_75);
    expect(r).toMatchObject({ lohnsteuer: 2422_13, soli: 86_42 });
  });

  it("lehnt Geschäftsführer (Art. 16 DBA Belgien) und pauschale Lohnsteuer ab", () => {
    const meldung = (weiteres: Partial<LohnStammdaten>, eingabe: Partial<LohnabrechnungEingabe> = {}) => {
      const r = lohnabrechnung({ jahr: 2026, monat: 3, bundesland: "NW", stammdaten: { ...LOHN, ...weiteres, ausland: BE }, ...eingabe });
      return r.ok ? null : r.meldung;
    };
    expect(meldung({ art: "ggf" })).toContain("Geschäftsführer einer GmbH");
    expect(meldung({}, { posten: [posten("fahrtkosten", 50_00)] })).toContain("nicht geregelt");
  });
});

describe("Grenzgänger aus der Schweiz (Art. 15a DBA Schweiz)", () => {
  const CH: LohnAusland = { art: "schweiz", staat: "CH", grenzgaenger: true };

  it("begrenzt die Lohnsteuer auf 4,5 % des steuerpflichtigen Lohns (Rz 25)", () => {
    // 4.878 DM ohne 300 DM steuerfreie Nachtarbeitszuschläge
    expect(begrenzteSteuer({ lohnsteuer: 900_00, soli: 0, kirchensteuer: 0 }, 4578_00).lohnsteuer).toBe(206_01);
  });

  it("lässt eine niedrigere Lohnsteuer, wie sie ist (Rz 27)", () => {
    // Höchstens 49,50 DM, nach der Tabelle 32,08 DM
    expect(begrenzteSteuer({ lohnsteuer: 32_08, soli: 0, kirchensteuer: 0 }, 1100_00).lohnsteuer).toBe(32_08);
    expect(begrenzteSteuer({ lohnsteuer: 60_00, soli: 0, kirchensteuer: 0 }, 1100_00).lohnsteuer).toBe(49_50);
  });

  it("kürzt zuerst den Solidaritätszuschlag (§ 5 SolZG)", () => {
    expect(begrenzteSteuer({ lohnsteuer: 40_00, soli: 20_00, kirchensteuer: 0 }, 1000_00)).toEqual({ lohnsteuer: 40_00, soli: 5_00, kirchensteuer: 0 });
    expect(begrenzteSteuer({ lohnsteuer: 60_00, soli: 20_00, kirchensteuer: 0 }, 1000_00)).toEqual({ lohnsteuer: 45_00, soli: 0, kirchensteuer: 0 });
  });

  const beitragspflichtig = { kv: 9000_00, pv: 9000_00, rvAv: 9000_00 };
  const jahresstand = { svTage: 60, arbeitslohn: 9000_00, freibetrag: 0, hinzurechnung: 0, beitragspflichtig, einmalig: 0 };

  it("rechnet laufenden Lohn und Einmalzahlung zusammen, ohne die Sozialversicherung zu ändern", () => {
    const mit = { posten: [posten("weihnachtsgeld", 2000_00)], jahresstand };
    const normal = rechne(null, {}, mit);
    const r = rechne(CH, {}, mit);
    expect(normal.lohnsteuer).toBeGreaterThan(292_50);
    expect(r).toMatchObject({ lohnsteuer: 292_50, soli: 0, steuerBrutto: 6500_00, sv: normal.sv });
    expect(r.netto - normal.netto).toBe(normal.lohnsteuer + normal.soli - 292_50);
  });

  it("rechnet freigestellte Monate danach nicht zum voraussichtlichen Jahresarbeitslohn einer Einmalzahlung (§ 39b Abs. 3 EStG)", () => {
    const bonus = (spaeterFreigestellt?: number) =>
      rechne(null, {}, { posten: [posten("weihnachtsgeld", 2000_00)], jahresstand, ...(spaeterFreigestellt === undefined ? {} : { spaeterFreigestellt }) });
    const { lohnsteuer: laufend } = rechne(null);
    expect(bonus(0).lohnsteuer).toBe(bonus().lohnsteuer);
    // März mit 4.500 €: Ohne die neun Monate danach bleiben 13.500 € im Jahr, der Bonus wird viel niedriger besteuert
    expect(bonus(9).lohnsteuer - laufend).toBeLessThan((bonus().lohnsteuer - laufend) / 2);
  });

  it("zählt erlaubte Tage ohne Rückkehr (Protokoll Nr. 5 Buchst. g und i)", () => {
    const grenze = (eintritt: string, austritt: string | null, tageJeWoche = 5, betriebTageJeWoche: 5 | 6 = 5) =>
      nichtrueckkehrGrenze({ jahr: 2026, eintritt, austritt, tageJeWoche, betriebTageJeWoche });
    expect([grenze("2020-01-01", null), grenze("2026-01-01", "2026-12-31")]).toEqual([60, 60]);
    // Elf volle Monate und zwei volle Wochen im Januar
    expect(grenze("2026-01-12", "2026-12-31")).toBe(57);
    expect(grenze("2026-10-05", "2026-10-30")).toBe(3);
    expect(grenze("2026-09-01", null)).toBe(20);
    // 28. März bis 10. April hängen zusammen; mit einem vollen Monat dazwischen zählt jeder Rand für sich
    expect(grenze("2026-03-28", "2026-04-10")).toBe(2);
    expect(grenze("2026-03-28", "2026-05-10")).toBe(6);
    expect([2, 3, 4].map((tage) => grenze("2020-01-01", null, tage))).toEqual([26, 39, 52]);
    expect(grenze("2020-01-01", null, 2, 6)).toBe(22);
    expect(grenze("2027-01-01", null)).toBe(0);
  });

  it("lehnt Kirchensteuer und pauschale Lohnsteuer ab", () => {
    expect(() => rechne(CH, { konfession: "ev" })).toThrow("keine deutsche Kirchensteuer");
    expect(() => rechne(CH, {}, { posten: [posten("fahrtkosten", 50_00)] })).toThrow("begrenzen auch sie");
  });
});

describe("Freistellung von der Lohnsteuer (§ 39 Abs. 4 Nr. 5 EStG)", () => {
  const FR: LohnAusland = { art: "dba", staat: "FR", grenzgaenger: true, fr: "FR1" };

  it("behält keine Lohnsteuer ein und zahlt Beiträge weiter", () => {
    const [normal, r] = [rechne(null), rechne(FR)];
    expect(r).toMatchObject({ lohnsteuer: 0, soli: 0, kirchensteuer: 0, steuerBrutto: 0, pauschalBrutto: 0, brutto: 4500_00, svBrutto: 4500_00 });
    expect(r.netto).toBe(4500_00 - normal.sv.arbeitnehmer);
    expect(r.bestandteile[0]).toMatchObject({ steuerpflichtig: false, freistellung: "16a" });
    expect(rechne({ art: "ate", staat: "DE" }).bestandteile[0]).toMatchObject({ freistellung: "16b" });
  });

  it("rechnet keinen Monat mit Bescheinigung für einen Teil und keine pauschale Steuer daneben", () => {
    expect(() => rechne({ ...FR, nichtRechenbar: "nur für einen Teil" })).toThrow("nur für einen Teil");
    expect(() => rechne(FR, {}, { posten: [posten("fahrtkosten", 50_00)] })).toThrow("entfällt mit der Freistellung");
    expect(() => rechne(FR, { art: "minijob", monatsgehalt: 500_00 })).toThrow("pauschal versteuertem Lohn");
  });

  it("bescheinigt Zeile 16a, FR mit dem Land und keine Beiträge auf den freigestellten Lohn", () => {
    const monat = (m: number, a: LohnAusland | null, kv: LohnStammdaten["kv"] = LOHN.kv) => {
      const r = rechne(a, { kv, ...(kv.art === "gesetzlich" && kv.freiwillig ? { monatsgehalt: 7000_00 } : {}) }, { monat: m });
      const freigestellt = r.bestandteile.filter((b) => b.freistellung).reduce((s, b) => s + b.betrag, 0);
      const stammdaten = { ...LOHN, kv, ...(a ? { ausland: a } : {}) };
      return { ...r, monat: m, zahltag: `2026-${String(m).padStart(2, "0")}-25`, stammdaten, ...(freigestellt ? { weitere: { "16a": freigestellt } } : {}) };
    };
    const jahr = (monate: ReturnType<typeof monat>[]) => {
      const r = lohnsteuerbescheinigung({
        jahr: 2026,
        eintritt: "2026-01-01",
        austritt: "2026-03-31",
        abrechnungen: monate,
        entwuerfe: [],
        heute: "2026-04-10",
      });
      if (r.status !== "bereit") throw new Error(r.meldung);
      return r.werte;
    };
    const normal = rechne(null);
    const werte = jahr([monat(1, null), monat(2, FR), monat(3, FR)]);
    expect(werte).toMatchObject({ bruttoarbeitslohn: 4500_00, weitere: { "16a": 9000_00 }, grenzgaengerFr: "FR1", lohnsteuer: normal.lohnsteuer });
    expect(werte).toMatchObject({ rvArbeitgeber: normal.sv.rv.ag, avArbeitnehmer: normal.sv.av.an, kvArbeitnehmer: normal.sv.kv.an + normal.sv.kvZusatz.an });
    // Freiwillig Versicherte: Beiträge und Zuschuss zur Kranken- und Pflegeversicherung ganz, Renten- und Arbeitslosenversicherung nicht
    const frei = jahr([1, 2, 3].map((m) => monat(m, FR, { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: true })));
    expect(frei).toMatchObject({ bruttoarbeitslohn: 0, rvArbeitgeber: 0, rvArbeitnehmer: 0, avArbeitnehmer: 0 });
    expect(frei.kvArbeitnehmer).toBe(2 * frei.zuschussGkv!);
  });

  it("schließt den Jahresausgleich aus, ein Wohnsitz im Ausland nicht (§ 42b Abs. 1 Satz 1 und 3 EStG)", () => {
    const monate = Array.from({ length: 12 }, (_, i) => ({ ...rechne(null), monat: i + 1, zuschuss: 0, stammdaten: LOHN as LohnStammdaten }));
    const e = { jahr: 2026, bundesland: "BW" as const, eintritt: "2025-01-01", austritt: null, unterbrechungen: 0, monate };
    expect(ausgleichAusschluss(e)).toEqual([]);
    const mit = (ausland: LohnAusland) =>
      ausgleichAusschluss({ ...e, monate: monate.map((m, i) => (i === 0 ? { ...m, stammdaten: { ...LOHN, ausland } } : m)) });
    expect(mit(FR)[0]).toContain("Nr. 6");
    expect(mit({ art: "wohnsitz", staat: "PL" })).toEqual([]);
    expect(mit({ art: "belgien", staat: "BE" })).toEqual([expect.stringContaining("nur in einem Teil des Jahres, das rechnet OpenBuch nicht")]);
  });
});

describe("Jahresausgleich mit Wohnsitz im Ausland (§ 42b EStG)", () => {
  const ausgleich = (ausland: LohnAusland, gehalt: (monat: number) => number) =>
    jahresausgleich({
      ...{ jahr: 2026, bundesland: "BW", eintritt: "2025-01-01", austritt: null, unterbrechungen: 0 },
      monate: Array.from({ length: 12 }, (_, i) => {
        const stammdaten = { ...LOHN, monatsgehalt: gehalt(i + 1), ausland };
        return { ...rechne(ausland, { monatsgehalt: gehalt(i + 1) }, { monat: i + 1 }), monat: i + 1, zuschuss: 0, stammdaten };
      }),
    });
  const steuer = (lohnsteuer: number) => ({ lohnsteuer, soli: 0, kirchensteuer: 0 });

  it("mindert auch die Jahressteuer für Belgien: 5.206,62 € einbehalten, 5.570 € × 92 % = 5.124,40 € im Jahr, 82,22 € zurück", () => {
    expect(ausgleich({ art: "belgien", staat: "BE" }, (m) => (m <= 6 ? 4500_00 : 3000_00))).toEqual({
      ...{ ok: true, arbeitslohn: 45_000_00 },
      ...{ erhoben: steuer(5206_62), jahressteuer: steuer(5124_40), erstattung: steuer(82_22) },
    });
  });

  it("begrenzt für die Schweiz auch das Jahr: 4,5 % von 4.500 € im Dezember einbehalten, 75 € Jahressteuer, 127,50 € zurück", () => {
    // 17.700 € − 1.230 € − 36 € − Vorsorgepauschale 3.567 € (9,3 % und 10,85 %) = 12.867 €; y = 0,0519; (914,51 × y + 1.400) × y = 75 € (§ 32a EStG)
    expect(ausgleich({ art: "schweiz", staat: "CH", grenzgaenger: true }, (m) => (m <= 11 ? 1200_00 : 4500_00))).toEqual({
      ...{ ok: true, arbeitslohn: 17_700_00 },
      ...{ erhoben: steuer(202_50), jahressteuer: steuer(75_00), erstattung: steuer(127_50) },
    });
    // 4,5 % von 45.000 € sind dieselben 2.025 €, die monatlich einbehalten sind
    expect(ausgleich({ art: "schweiz", staat: "CH", grenzgaenger: true }, (m) => (m <= 6 ? 4500_00 : 3000_00))).toMatchObject({
      ...{ erhoben: steuer(2025_00), jahressteuer: steuer(2025_00), erstattung: steuer(0) },
    });
  });

  it("rechnet nur mit Wohnsitz im Ausland wie im Inland", () => {
    const { jahressteuer } = ausgleich({ art: "wohnsitz", staat: "PL" }, () => 4500_00) as { jahressteuer: unknown };
    expect(jahressteuer).toEqual(steuer(7802_00));
  });
});
