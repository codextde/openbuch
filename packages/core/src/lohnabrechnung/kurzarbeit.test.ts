import { describe, expect, it } from "vitest";
import { fiktivesEntgelt, kurzarbeitergeld, type KugMerkmale, rechnerischerLeistungssatz } from "../kurzarbeit/betrag.ts";
import { bescheinigungZeilen } from "../openbuch/bescheinigung-zeilen.ts";
import { LOHNARTEN, lohnposten } from "../lohnarten.ts";
import { sozialversicherung } from "../sozialversicherung/index.ts";
import { laufenderArbeitgeberanteil } from "../bescheinigung/erstattung.ts";
import { ohneFiktives } from "../kurzarbeit/fiktiv.ts";
import { lohnBuchung } from "../lohn-buchung.ts";
import { lohnsteuerbescheinigung } from "../lohnsteuerbescheinigung.ts";
import { lohnabrechnung, steuerfreieBezuege } from "./index.ts";
import { ausgleichAusschluss } from "./jahresausgleich.ts";
import { pfaendungsfrei } from "../pfaendung.ts";
import type { LohnabrechnungEingabe, LohnStammdaten } from "./typen.ts";

const III1: KugMerkmale = { steuerklasse: 3, faktor: 1000, leistungssatz: 1, ohneSteuer: false };

describe("Tabelle zur Berechnung des Kurzarbeitergeldes 2026 (Bundesagentur, kug050-2026)", () => {
  // Zeilen der Tabelle: Entgelt, Leistungssatz, ohne Steuer, I/IV, II, III, V, VI
  it.each([
    [8_390_00, 2, 4032_00, 2825_51, 2925_60, 3263_10, 2438_95, 2409_19],
    [8_410_00, 1, 4513_12, 3160_18, 3271_95, 3650_61, 2728_53, 2695_28],
    [8_429_99, 2, 4041_60, 2830_01, 2930_11, 3269_20, 2443_46, 2413_69],
    [8_450_00, 1, 4534_56, 3169_88, 3281_65, 3664_01, 2738_22, 2704_98],
    [12_000_00, 2, 4060_80, 2838_70, 2938_79, 3281_20, 2452_14, 2422_37],
  ] as const)("%i Cent, Leistungssatz %i", (entgelt, leistungssatz, ohne, ...klassen) => {
    const satz = (steuerklasse: 1 | 2 | 3 | 5 | 6, ohneSteuer = false) =>
      rechnerischerLeistungssatz(2026, entgelt, { steuerklasse, faktor: 1000, leistungssatz, ohneSteuer });
    expect([satz(1, true), satz(1), satz(2), satz(3), satz(5), satz(6)]).toEqual([ohne, ...klassen]);
  });

  it("Klasse III, Leistungssatz 1: 2.500 € Soll und 1.250 € Ist", () => {
    const k = kurzarbeitergeld(2026, { ...III1, istZusatz: 0, ausfall: 80_00, krank: 0, sollStunden: 160_00 }, { soll: 2_500_00, gezahlt: 1_250_00 });
    expect(k).toMatchObject({ satzSoll: 1_340_00, satzIst: 675_36, kug: 664_64, krankengeld: 0 });
  });
});

describe("Leistung und fiktives Entgelt", () => {
  it("teilt nach Stunden, wenn ein Teil Krankengeld in Höhe des Kurzarbeitergeldes ist", () => {
    const k = kurzarbeitergeld(2026, { ...III1, istZusatz: 0, ausfall: 24_00, krank: 16_00, sollStunden: 176_00 }, { soll: 2_640_00, gezahlt: 2_040_00 })!;
    expect(k.jeStunde).toBe(Math.round((k.satzSoll - k.satzIst) / 40));
    expect([k.kug, k.krankengeld]).toEqual([24 * k.jeStunde, 16 * k.jeStunde]);
    // lohn-info.de, Kurzarbeitergeld und Krankheit: 600 € Ausfall, 80 % davon, 24 von 40 Stunden
    expect(fiktivesEntgelt(2026, k)).toBe(288_00);
  });

  it.each([
    // AOK, Kurzarbeit und Sozialversicherung
    [3_168_00, 2_160_00, 806_40],
    [6_512_00, 4_440_00, 1_657_60],
    [5_000_00, 2_200_00, 2_240_00],
  ])("80 %% des Ausfalls: Soll %i, Ist %i", (soll, ist, fiktiv) => {
    expect(fiktivesEntgelt(2027, { soll, ist, ausfall: 1, krank: 0 })).toBe(fiktiv);
  });

  it("kappt das Soll an der Grenze der Rentenversicherung und das Entgelt der Krankenversicherung an ihrer", () => {
    // Aufbau wie das Beispiel der Bundesagentur (Hinweise zum Antragsverfahren) mit den Grenzen 2026: 8.450 € und 5.812,50 €
    const fiktiv = fiktivesEntgelt(2026, { soll: 10_000_00, ist: 3_000_00, ausfall: 1, krank: 0 });
    expect(fiktiv).toBe(4_360_00);
    const sv = sozialversicherung(2026, {
      personengruppe: "beschaeftigt",
      entgelt: 3_000_00,
      regelmaessigesEntgelt: 10_000_00,
      kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: true },
      pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
      sachsen: false,
      umlagen: { u1: 160, u2: 44 },
      fiktiv,
    });
    expect(sv).toMatchObject({
      ok: true,
      bemessung: { kvPv: 5_812_50, rvAv: 7_360_00 },
      fiktiv: { kv: 2_812_50, pv: 2_812_50, rv: 4_360_00, beitraege: { kv: 410_62, kvZusatz: 81_56, pv: 101_26, rv: 810_96 } },
      // Nur vom gezahlten Lohn: Arbeitslosenversicherung, Umlagen und der Anteil der Person mit Zuschlag für Kinderlose
      av: { an: 39_00, ag: 39_00 },
      umlagen: { u1: 48_00, u2: 13_20, insolvenzgeld: 4_50 },
      kv: { an: 219_00, ag: 219_00 + 410_62 },
      pv: { an: 72_00, ag: 54_00 + 101_26 },
      rv: { an: 279_00, ag: 279_00 + 810_96 },
    });
  });

  it("rechnet das fiktive Entgelt in die Jahresgrenze einer Einmalzahlung ein (AOK, September 2027)", () => {
    const sv = sozialversicherung(2027, {
      personengruppe: "beschaeftigt",
      entgelt: 5_000_00,
      kv: { art: "gesetzlich", zusatzbeitrag: 290 },
      pflege: { kinderlosenzuschlag: false, kinderUnter25: 0 },
      sachsen: false,
      umlagen: { u1: null, u2: 44 },
      einmalzahlung: {
        betrag: 15_000_00,
        svTage: 270,
        bisher: { kv: 39_440_00, pv: 39_440_00, rvAv: 39_440_00 },
        maerz: false,
        vereinbart: false,
      },
    });
    expect(sv).toMatchObject({ ok: true, einmalig: { kvPv: 12_935_00, rvAv: 15_000_00 } });
  });
});

const PERSON: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3_000_00,
  eintritt: "2020-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: false },
};
const rechne = (person: Partial<LohnStammdaten>, kurzarbeit: LohnabrechnungEingabe["kurzarbeit"], weiteres: Partial<LohnabrechnungEingabe> = {}) =>
  lohnabrechnung({ jahr: 2026, monat: 9, bundesland: "NW", stammdaten: { ...PERSON, ...person }, kurzarbeit, ...weiteres });
const HALB = { steuerklasse: 1, faktor: 1000, leistungssatz: 2, ohneSteuer: false, istZusatz: 0, ausfall: 80_00, krank: 0, sollStunden: 160_00 } as const;

describe("Abrechnung mit Kurzarbeit", () => {
  it("zahlt den gekürzten Lohn und das Kurzarbeitergeld aus", () => {
    const a = rechne({}, HALB);
    if (!a.ok) throw new Error(a.meldung);
    const kug = a.sv.kurzarbeit!;
    expect(kug).toMatchObject({ soll: 3_000_00, ist: 1_500_00, kug: kug.satzSoll - kug.satzIst });
    expect([a.brutto, a.steuerBrutto, a.svBrutto]).toEqual([1_500_00, 1_500_00, 1_500_00]);
    expect(a.bestandteile.at(-1)).toMatchObject({ lohnart: "kurzarbeitergeld", betrag: kug.kug, steuerpflichtig: false, gesamtbrutto: false });
    expect(a.auszahlung).toBe(a.netto + kug.kug);
    expect(a.sv.bemessung).toMatchObject({ kvPv: 2_700_00, rvAv: 2_700_00, arbeitnehmer: null });
    // Der Anteil der Person kommt nur aus dem gezahlten Lohn, auch wenn er unter 2.000 € liegt
    expect(a.sv.rv.an).toBe(139_50);
  });

  it("rechnet Kurzarbeit null ohne Lohn", () => {
    const a = rechne({}, { ...HALB, ausfall: 160_00 });
    expect(a).toMatchObject({ ok: true, brutto: 0, netto: 0, lohnsteuer: 0, sv: { arbeitnehmer: 0, umlagen: { u1: 0, u2: 0, insolvenzgeld: 0 } } });
    if (a.ok) expect(a.auszahlung).toBe(rechnerischerLeistungssatz(2026, 3_000_00, HALB));
  });

  it("zählt beim Stundenlohn die ausgefallenen Stunden und lässt Überstunden aus dem Soll", () => {
    // Hinweise der Bundesagentur: 154 Stunden zu 15 € und 26 € vermögenswirksame Leistungen, die Hälfte fällt aus
    const posten = (key: "stunden" | "zulage" | "ueberstunden", eingabe: { menge?: number; betrag?: number }) => {
      const r = lohnposten(key, LOHNARTEN[key], { satz: null, menge: null, betrag: null, ...eingabe }, 15_00);
      if (!r.ok) throw new Error(r.meldung);
      return r.posten;
    };
    const kurz = { ...HALB, steuerklasse: 3, leistungssatz: 1, ausfall: 77_00, sollStunden: 154_00 } as const;
    const a = rechne({ stundenlohn: 15_00, monatsgehalt: 2_600_00 }, kurz, {
      posten: [posten("stunden", { menge: 77_00 }), posten("zulage", { betrag: 26_00 })],
    });
    expect(a).toMatchObject({ ok: true, sv: { kurzarbeit: { soll: 2_336_00, ist: 1_181_00 } } });
    const mitUeberstunden = rechne({ stundenlohn: 15_00, monatsgehalt: 2_600_00 }, kurz, {
      posten: [posten("stunden", { menge: 77_00 }), posten("ueberstunden", { menge: 5_00 })],
    });
    expect(mitUeberstunden).toMatchObject({ ok: true, sv: { kurzarbeit: { soll: 2_310_00, ist: 1_230_00 } } });
  });

  it("zahlt keine Stunde zweimal, wenn beim Stundenlohn auch an kranken Tagen Arbeit ausfällt", () => {
    const posten = (key: "stunden" | "krankenlohn", menge: number) => {
      const r = lohnposten(key, LOHNARTEN[key], { satz: null, menge, betrag: null }, 25_00);
      if (!r.ok) throw new Error(r.meldung);
      return r.posten;
    };
    // 176 Stunden, 88 fallen aus, 40 davon in zwei kranken Wochen mit 80 Stunden
    const kurz = { ...HALB, ausfall: 88_00, sollStunden: 176_00 } as const;
    const mit = (stunden: number, krank: number) =>
      rechne({ stundenlohn: 25_00, monatsgehalt: 4_350_00, pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 } }, kurz, {
        posten: [posten("stunden", stunden), ...(krank ? [posten("krankenlohn", krank)] : [])],
      });
    const a = mit(48_00, 40_00);
    if (!a.ok) throw new Error(a.meldung);
    expect(a).toMatchObject({ brutto: 2_200_00, sv: { kurzarbeit: { soll: 4_400_00, ist: 2_200_00, fehlt: 2_200_00 } } });
    expect(a.auszahlung).toBe(2_348_90);
    expect(a.hinweise.join()).not.toMatch(/zusammen/);
    expect(mit(48_00, 80_00)).toMatchObject({ ok: false, meldung: expect.stringMatching(/\(128,00\).*\(88,00\) sind zusammen mehr als die 176,00/) });
    const luecke = mit(48_00, 0);
    expect(luecke.ok && luecke.hinweise.join()).toMatch(/zusammen 136,00 von 176,00/);
  });

  it("lässt Kurzarbeitergeld bei der Verrechnung ganz unpfändbar (§§ 394 BGB, 850c, 850e Nr. 2a ZPO)", () => {
    const { netto, auszahlung, sv } = rechne({}, HALB) as Extract<ReturnType<typeof rechne>, { ok: true }>;
    const frei = pfaendungsfrei(netto, 0, 2026, 9)! + sv.kurzarbeit!.kug;
    const hinweise = (vorschussOffen: number) => {
      const a = rechne({}, HALB, { vorschussOffen });
      return a.ok ? a.hinweise.join() : a.meldung;
    };
    expect(hinweise(auszahlung - frei)).not.toContain("unpfändbar");
    expect(hinweise(auszahlung - frei + 1)).toContain("mit dem Kurzarbeitergeld sind unpfändbar");
  });

  it("steht in Zeile 15 und 15a, ohne die Beiträge des Arbeitgebers aus dem Ausfall in 22a (LStH, Anhang 23 I)", () => {
    const a = rechne({}, HALB);
    if (!a.ok) throw new Error(a.meldung);
    const weitere = bescheinigungZeilen(a.bestandteile);
    const { kug } = a.sv.kurzarbeit!;
    expect(weitere).toEqual({ 15: kug, "15a": kug });
    expect(steuerfreieBezuege(a.bestandteile)).toBe(kug);
    const monat = { ...a, monat: 9, zahltag: "2026-09-30", stammdaten: { ...PERSON, eintritt: "2026-09-01" }, weitere };
    const r = lohnsteuerbescheinigung({
      jahr: 2026,
      eintritt: "2026-09-01",
      austritt: "2026-09-30",
      abrechnungen: [monat],
      entwuerfe: [],
      heute: "2026-10-05",
    });
    expect(r).toMatchObject({ status: "bereit", werte: { bruttoarbeitslohn: 1_500_00, rvArbeitgeber: 139_50, rvArbeitnehmer: 139_50, weitere } });
    // Der Aufwand für Entgeltfortzahlung kennt nur die Beiträge aus dem gezahlten Lohn
    const { sv } = a;
    expect(laufenderArbeitgeberanteil(sv)).toBe(sv.kv.an + sv.kvZusatz.an + sv.pv.an + sv.rv.an + sv.av.an);
    expect(ohneFiktives(sv).bemessung).toMatchObject({ kvPv: 1_500_00, rvAv: 1_500_00 });
  });

  it("schließt den Jahresausgleich aus", () => {
    const a = rechne({}, HALB);
    if (!a.ok) throw new Error(a.meldung);
    const monate = Array.from({ length: 12 }, (_, i) => ({ ...a, monat: i + 1, zuschuss: 0, stammdaten: PERSON }));
    const gruende = ausgleichAusschluss({ jahr: 2026, bundesland: "NW", eintritt: "2020-01-01", austritt: null, unterbrechungen: 0, monate });
    expect(gruende.join()).toMatch(/Kurzarbeitergeld/);
  });

  it("bucht das Kurzarbeitergeld als Forderung an die Agentur, nur die Beiträge sind Aufwand", () => {
    const a = rechne({}, HALB);
    if (!a.ok) throw new Error(a.meldung);
    const { sv, brutto, lohnsteuer, soli, kirchensteuer, netto, auszahlung, bestandteile } = a;
    const buchung = lohnBuchung(
      {
        art: "beschaeftigt",
        bestandteile,
        brutto,
        lohnsteuer,
        soli,
        kirchensteuer,
        svArbeitnehmer: sv.arbeitnehmer,
        svArbeitgeber: sv.arbeitgeber,
        pauschsteuer: 0,
        netto,
        auszahlung,
      },
      "SKR03",
      "gmbh",
    );
    if (!buchung.ok) throw new Error(buchung.meldung);
    const konto = new Map(buchung.lines.map((l) => [l.account, l.debit - l.credit]));
    expect([konto.get("4120"), konto.get("1544"), konto.get("1740")]).toEqual([1_500_00, sv.kurzarbeit!.kug, -auszahlung]);
    expect([...konto.values()].reduce((s, n) => s + n, 0)).toBe(0);
  });

  it.each([
    [{ art: "minijob" as const, monatsgehalt: 500_00 }, HALB, /nicht im Minijob/],
    [{ kv: { art: "privat" as const, basisbeitrag: 400_00, arbeitgeberzuschuss: 200_00 } }, HALB, /privater Krankenversicherung/],
    [{ monatsgehalt: 1_900_00 }, HALB, /Übergangsbereich/],
    [{ eintritt: "2026-09-10" }, HALB, /nur in ganzen Monaten/],
    [{}, { ...HALB, ausfall: 0 }, /fehlen die Ausfallstunden/],
    [{}, { ...HALB, ausfall: 170_00 }, /mehr Ausfallstunden/],
    [{}, { ...HALB, soll: 1_500_00 }, /kein Kurzarbeitergeld/],
    [{}, { ...HALB, ohneSteuer: true }, /Wohnsitz in einem Staat/],
    [{ monatsgehalt: 20_000_00 }, HALB, /denselben Betrag/],
  ])("lehnt ab: %o", (person, kurzarbeit, meldung) => {
    const a = rechne(person, kurzarbeit);
    expect(a).toMatchObject({ ok: false, meldung: expect.stringMatching(meldung) });
  });
});
