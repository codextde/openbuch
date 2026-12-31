import { describe, expect, it } from "vitest";
import { uebergang } from "./beschaeftigt.ts";
import { type SvBeschaeftigt, sozialversicherung, sozialversicherungJahr, svBeschaeftigtJahr } from "./index.ts";
import { anteilAnGrenze } from "./rechnen.ts";

/*
 * Mehrere Beschäftigungen im Übergangsbereich: Beispiele 15 bis 16c des Gemeinsamen Rundschreibens „Beschäftigungsverhältnisse im
 * Übergangsbereich“ vom 20.12.2022 mit den Werten von 2023 (520 €, F 0,6922). Die Monate des Beispiels haben 30 Tage.
 */

const WERTE_2023 = { ...sozialversicherungJahr(2026)!.werte, ...svBeschaeftigtJahr(2026)!.werte, geringfuegigkeitsgrenze: 520_00, faktorF: 6922 };

const JOB: SvBeschaeftigt = {
  personengruppe: "beschaeftigt",
  entgelt: 0,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  sachsen: false,
  umlagen: { u1: 160, u2: 44 },
};
const bemessung = (entgelt: number, andere: number, weiteres: { svTage?: number; ganzerMonat?: boolean; ohneAv?: boolean } = {}) =>
  uebergang(
    {
      ...JOB,
      entgelt,
      ...(weiteres.svTage ? { svTage: weiteres.svTage } : {}),
      mehrfach: { regelmaessig: [andere], imMonat: [andere], ganzerMonat: weiteres.ganzerMonat ?? false, ohneAv: weiteres.ohneAv ?? false, avAnders: false },
    },
    WERTE_2023,
  );

describe("Mehrere Beschäftigungen im Übergangsbereich", () => {
  it.each([
    ["15 A", 350_00, 370_00, {}, 282_71, 131_38],
    ["15 B", 370_00, 350_00, {}, 298_86, 138_89],
    ["16a A, 20 Tage", 240_00, 160_00, { svTage: 20 }, 179_44, 43_24],
    ["16a B, 20 Tage", 160_00, 240_00, { svTage: 20 }, 119_63, 28_83],
    ["16b A", 600_00, 150_00, {}, 491_86, 248_65],
    ["16b C, 15 Tage neben einem ganzen Monat", 150_00, 600_00, { svTage: 15, ganzerMonat: true, ohneAv: true }, 122_96, 62_16],
    ["16c A, 26 Tage", 468_00, 150_00, { svTage: 26 }, 376_66, 171_24],
  ])("Beispiel %s", (_, entgelt, andere, weiteres, gesamt, arbeitnehmer) => {
    expect(bemessung(entgelt, andere, weiteres).bemessung).toMatchObject({ rvAv: gesamt, arbeitnehmer });
  });

  it("der weitere Minijob neben der Hauptbeschäftigung ist frei in der Arbeitslosenversicherung", () => {
    const c = bemessung(150_00, 600_00, { svTage: 15, ganzerMonat: true, ohneAv: true });
    expect(c.av).toEqual({ an: 0, ag: 0 });
    expect(c.rv.ag).toBeGreaterThan(c.rv.an);
  });
});

describe("Beitragsbemessungsgrenze bei mehreren Beschäftigungen (§ 22 Abs. 2 SGB IV)", () => {
  it("jedes Entgelt höchstens mit der Grenze, dann im Verhältnis", () => {
    // 6.000 € und 4.000 € bei 5.000 €: 5.000 und 4.000 zusammen 9.000, Anteil 5/9 von 5.000 €
    expect(anteilAnGrenze(6000_00, [4000_00], 5000_00)).toBe(2777_78);
    expect(anteilAnGrenze(4000_00, [6000_00], 5000_00)).toBe(2222_22);
    expect(anteilAnGrenze(2000_00, [1000_00], 5000_00)).toBe(2000_00);
  });

  it("kürzt je Zweig nach seiner Grenze", () => {
    const { werte } = svBeschaeftigtJahr(2026)!;
    const r = sozialversicherung(2026, {
      ...JOB,
      entgelt: 4000_00,
      mehrfach: { regelmaessig: [4000_00], imMonat: [4000_00], ganzerMonat: true, ohneAv: false, avAnders: false },
    });
    expect(r).toMatchObject({ ok: true, bemessung: { kvPv: Math.round(werte.bbgKv / 2), rvAv: 4000_00 } });
  });

  it("frei in der Krankenversicherung: Der zweite Minijob mindert nur die Bemessung der Rentenversicherung", () => {
    const { werte } = svBeschaeftigtJahr(2026)!;
    const mehrfach = { regelmaessig: [300_00], imMonat: [300_00], ganzerMonat: true, ohneAv: false, avAnders: true };
    const mit = (entgelt: number, kv: SvBeschaeftigt["kv"], kvAllein: boolean) =>
      sozialversicherung(2026, { ...JOB, entgelt, kv, mehrfach: { ...mehrfach, ...(kvAllein ? { kvAllein: true as const } : {}) } });
    const freiwillig = { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: true } as const;
    const privat = { art: "privat", beitragKv: 800_00, beitragPv: 100_00 } as const;
    expect(mit(7000_00, freiwillig, true)).toMatchObject({ ok: true, bemessung: { kvPv: werte.bbgKv, rvAv: 7000_00 } });
    expect(mit(8400_00, freiwillig, true)).toMatchObject({ ok: true, bemessung: { kvPv: werte.bbgKv, rvAv: Math.round((8450_00 * 8400) / 8700) } });
    expect(mit(7000_00, privat, true)).toMatchObject({ ok: true });
    expect(mit(7000_00, privat, false)).toMatchObject({ ok: false });
  });

  it("eine Einmalzahlung über der gemeinsamen Grenze rechnet OpenBuch nicht", () => {
    const r = sozialversicherung(2026, {
      ...JOB,
      entgelt: 4000_00,
      einmalzahlung: { betrag: 3000_00, monat: 6, svTage: 180, bisher: { kv: 0, pv: 0, rvAv: 0 } } as never,
      mehrfach: { regelmaessig: [2000_00], imMonat: [2000_00], ganzerMonat: true, ohneAv: false, avAnders: false },
    });
    expect(r).toMatchObject({ ok: false, meldung: expect.stringContaining("Krankenkasse") });
  });
});
