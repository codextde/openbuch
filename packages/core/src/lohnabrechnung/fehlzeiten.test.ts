import { describe, expect, it } from "vitest";
import { LOHNARTEN, lohnposten } from "../lohnarten.ts";
import { type Fehlzeit, lohnabrechnung, type LohnStammdaten, monatstage } from "./index.ts";

/* Zeiten ohne Lohn in einem laufenden Arbeitsverhältnis; Beispiele nach der Gemeinsamen Verlautbarung vom 12.03.2013 */

const tage = (von: string, bis: string, ...fehlzeiten: Fehlzeit[]) => monatstage(von, bis, fehlzeiten);
const juni = (...fehlzeiten: Fehlzeit[]) => tage("2026-06-01", "2026-06-30", ...fehlzeiten);

describe("Sozialversicherungstage", () => {
  it("endet mit dem letzten Tag vor Krankengeld, Elternzeit oder Dienst", () => {
    for (const art of ["leistung", "elternzeit", "dienst"] as const) {
      expect(juni({ art, von: "2026-06-16", bis: null })).toEqual({ svTage: 15, lohntage: 15, lohnzeiten: [{ von: "2026-06-01", bis: "2026-06-15" }] });
    }
    expect(juni({ art: "leistung", von: "2026-06-11", bis: "2026-06-20" })).toMatchObject({
      svTage: 20,
      lohnzeiten: [
        { von: "2026-06-01", bis: "2026-06-10" },
        { von: "2026-06-21", bis: "2026-06-30" },
      ],
    });
  });

  it("zählt unbezahlt frei bis zu einem Monat mit und danach nicht", () => {
    const abMai20: Fehlzeit = { art: "unbezahlt", von: "2026-05-20", bis: null };
    expect(tage("2026-05-01", "2026-05-31", abMai20)).toMatchObject({ svTage: 30, lohntage: 30 });
    expect(juni(abMai20)).toMatchObject({ svTage: 19, lohnzeiten: [] });
    expect(tage("2026-07-01", "2026-07-31", abMai20).svTage).toBe(0);
    // Ein ganzer Juni ist genau ein Monat
    expect(juni({ art: "unbezahlt", von: "2026-06-01", bis: "2026-06-30" })).toMatchObject({ svTage: 30, lohnzeiten: [] });
  });

  it("verlagert Lohn nach einem Neubeginn nicht auf die Zeit davor und verlängert den Monat nicht durch zwei Einträge", () => {
    const geteilt: Fehlzeit[] = [
      { art: "unbezahlt", von: "2026-05-11", bis: "2026-05-31" },
      { art: "unbezahlt", von: "2026-06-01", bis: "2026-06-20" },
    ];
    expect(juni(...geteilt)).toEqual({ svTage: 20, lohntage: 10, lohnzeiten: [{ von: "2026-06-21", bis: "2026-06-30" }] });
  });

  it("nimmt im ganzen Februar und Mai 30 Tage und zählt Teilmonate nach Kalendertagen", () => {
    expect(tage("2026-02-01", "2026-02-28").svTage).toBe(30);
    expect(tage("2026-05-01", "2026-05-31").svTage).toBe(30);
    expect(tage("2026-02-01", "2026-02-28", { art: "leistung", von: "2026-02-28", bis: null }).svTage).toBe(27);
  });
});

describe("Abrechnung mit Fehlzeit", () => {
  const LENA: LohnStammdaten = {
    art: "beschaeftigt",
    monatsgehalt: 1500_00,
    eintritt: "2024-01-01",
    austritt: null,
    steuerklasse: 1,
    faktor: 1000,
    kinderfreibetraege: 0,
    konfession: null,
    kv: { art: "gesetzlich", zusatzbeitrag: 290 },
    pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
    umlagen: { u1: 160, u2: 44 },
    minijob: { rvBefreit: false, pauschsteuer: true },
  };
  const abMitte: Fehlzeit = { art: "leistung", von: "2026-06-16", bis: null };
  const rechne = (monatsgehalt: number, fehlzeiten: Fehlzeit[], monat = 6) =>
    lohnabrechnung({ jahr: 2026, monat, stammdaten: { ...LENA, monatsgehalt }, bundesland: "BY", fehlzeiten });

  it("rechnet den Midijob mit dem auf den Monat hochgerechneten Entgelt", () => {
    const r = rechne(1500_00, [abMitte]);
    expect(r).toMatchObject({ ok: true, brutto: 750_00, svTage: 15, steuertage: 30, sv: { arbeitnehmer: 135_80, arbeitgeber: 181_67 } });
  });

  it("kürzt die Beitragsbemessungsgrenze nach Sozialversicherungstagen", () => {
    expect(rechne(7000_00, [abMitte])).toMatchObject({ ok: true, brutto: 3500_00, sv: { bemessung: { kvPv: 2906_25, rvAv: 3500_00 } } });
    // Unbezahlt frei bis zu einem Monat lässt die Grenze stehen
    expect(rechne(7000_00, [{ art: "unbezahlt", von: "2026-06-16", bis: "2026-06-30" }])).toMatchObject({ svTage: 30, sv: { bemessung: { kvPv: 3500_00 } } });
  });

  it("lehnt einen Monat ganz ohne Lohn ab", () => {
    expect(rechne(1500_00, [abMitte], 7)).toMatchObject({ ok: false, meldung: expect.stringContaining("Im Juli 2026 gibt es laut den Anlässen") });
  });

  it("rechnet einen Monat nur mit Zuschuss zum Mutterschaftsgeld ab, frei von Steuer und Beiträgen", () => {
    const mutterschutz: Fehlzeit = { art: "leistung", von: "2026-04-08", bis: "2026-07-15" };
    const posten = (lohnart: "mutterschaftszuschuss" | "zulage" | "sachbezug50", betrag: number) => {
      const p = lohnposten(lohnart, LOHNARTEN[lohnart], { betrag, menge: null, satz: null }, null);
      if (!p.ok) throw new Error(p.meldung);
      return p.posten;
    };
    const mai = (...bezuege: ReturnType<typeof posten>[]) =>
      lohnabrechnung({ jahr: 2026, monat: 5, stammdaten: LENA, bundesland: "BY", fehlzeiten: [mutterschutz], posten: bezuege });
    const nur = { ok: true, svTage: 0, lohnsteuer: 0, auszahlung: 1401_20, sv: { arbeitnehmer: 0, arbeitgeber: 0 } };
    const zuschuss = posten("mutterschaftszuschuss", 1401_20);
    expect(mai(zuschuss)).toMatchObject(nur);
    expect(mai(posten("zulage", 1401_20))).toMatchObject({ ok: false, meldung: expect.stringContaining("laufende Bezüge") });
    // Ein Gutschein bis 50 € läuft weiter, darüber wäre er Lohn
    expect(mai(zuschuss, posten("sachbezug50", 50_00))).toMatchObject(nur);
    expect(mai(zuschuss, posten("sachbezug50", 50_01))).toMatchObject({ ok: false, meldung: expect.stringContaining("laufende Bezüge") });
  });
});
