import { describe, expect, it } from "vitest";
import { ohneFiktives } from "../kurzarbeit/fiktiv.ts";
import { lohnBuchung } from "../lohn-buchung.ts";
import { LOHNARTEN, lohnposten } from "../lohnarten.ts";
import { lohnabrechnung } from "./index.ts";
import type { LohnabrechnungEingabe, LohnStammdaten } from "./typen.ts";

/* Kurzarbeit mit privater Krankenversicherung, in Monaten mit Tagen ohne Lohn und mit Feiertagslohn in Höhe des Kurzarbeitergeldes; Leistungssätze aus der Tabelle der Bundesagentur 2026 (kug050) */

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
const KUG = { steuerklasse: 1, faktor: 1000, leistungssatz: 2, ohneSteuer: false, istZusatz: 0, krank: 0 } as const;
const rechne = (
  person: Partial<LohnStammdaten>,
  monat: number,
  kurzarbeit: LohnabrechnungEingabe["kurzarbeit"],
  weiteres: Partial<LohnabrechnungEingabe> = {},
) => lohnabrechnung({ jahr: 2026, monat, bundesland: "NW", stammdaten: { ...PERSON, ...person }, kurzarbeit, ...weiteres });
const gerechnet = (r: ReturnType<typeof rechne>) => {
  if (!r.ok) throw new Error(r.meldung);
  return r;
};

describe("Kurzarbeit bei privater Krankenversicherung (§ 257 Abs. 2 Satz 4 SGB V, § 61 Abs. 2 SGB XI)", () => {
  const privat = (beitragKv: number, beitragPv: number) => ({
    monatsgehalt: 7_000_00,
    kv: { art: "privat" as const, basisbeitrag: 500_00, arbeitgeberzuschuss: 0, beitragKv, beitragPv },
  });
  const halb = { ...KUG, ausfall: 80_00, sollStunden: 160_00 };

  it("zahlt den vollen Beitrag aus dem fiktiven Entgelt und vom Rest die Hälfte (Beispiel des Bundesministeriums für Gesundheit für 2026)", () => {
    const a = gerechnet(rechne(privat(600_00, 100_00), 9, halb));
    // Fiktiv 80 % von 3.500 €, bis zur Grenze 5.812,50 € noch 2.312,50 €: 14,6 % und 2,9 % sind 404,69 €; vom Rest 195,31 € die Hälfte
    expect(a.sv.fiktiv).toMatchObject({
      kv: 2_312_50,
      rv: 2_800_00,
      beitraege: { kv: 0, kvZusatz: 0, pv: 0, rv: 520_80 },
      zuschuss: { kv: 404_69, pv: 83_25 },
    });
    // Pflege ebenso: 3,6 % von 2.312,50 € sind 83,25 €, dazu die Hälfte von 16,75 €
    expect(a.sv.zuschuss).toEqual({ kv: 502_35, pv: 91_63 });
    expect(a.auszahlung).toBe(a.netto + a.sv.kurzarbeit!.kug + 502_35 + 91_63);
    // Der Betrieb zahlt keiner Kasse Beiträge zur Kranken- und Pflegeversicherung
    expect([a.sv.kv, a.sv.kvZusatz, a.sv.pv]).toEqual([
      { an: 0, ag: 0 },
      { an: 0, ag: 0 },
      { an: 0, ag: 0 },
    ]);
    // Die Umlagekasse erstattet nur, was auf den gezahlten Lohn entfällt
    expect(ohneFiktives(a.sv)).toMatchObject({ zuschuss: { kv: 97_66, pv: 8_38 }, bemessung: { kvPv: 3_500_00, rvAv: 3_500_00 } });
  });

  it("zahlt höchstens den Beitrag der Person", () => {
    expect(gerechnet(rechne(privat(300_00, 50_00), 9, halb)).sv.zuschuss).toEqual({ kv: 300_00, pv: 50_00 });
  });

  it("lehnt Krankengeld und Feiertagslohn in Höhe des Kurzarbeitergeldes ab", () => {
    expect(rechne(privat(600_00, 100_00), 9, { ...halb, krank: 8_00 })).toMatchObject({ ok: false, meldung: expect.stringContaining("§ 47b Abs. 4 SGB V") });
    expect(rechne(privat(600_00, 100_00), 9, { ...halb, feiertag: 8_00 })).toMatchObject({ ok: false, meldung: expect.stringContaining("den vollen Lohn") });
  });
});

describe("Kurzarbeit mit Tagen ohne Lohn (Hinweise Kug der Bundesagentur 12/2025, Nr. 11.1 und 11.2)", () => {
  // Ab dem 16. November: 15 von 30 Tagen, 1.500 € Gehalt; von 88 Stunden fallen 44 aus
  const kurz = { ...KUG, ausfall: 44_00, sollStunden: 88_00 };

  it("rechnet beim Eintritt im Monat, was davor fehlt, zum Ist-Entgelt", () => {
    const a = gerechnet(rechne({ eintritt: "2026-11-16" }, 11, kurz));
    expect(a).toMatchObject({ brutto: 750_00, svTage: 15, steuertage: 15 });
    // Soll 3.000 €, Ist 750 € und 1.500 € für die Tage davor; Tabelle: 1.261,20 € und 999,45 €
    expect(a.sv.kurzarbeit).toMatchObject({ soll: 3_000_00, ist: 2_250_00, fehlt: 750_00, kug: 261_75 });
    // 80 % von 750 €
    expect(a.sv.fiktiv).toMatchObject({ kv: 600_00, rv: 600_00, beitraege: { rv: 111_60 } });
    expect(a.hinweise.join()).toContain("§ 98 Abs. 1 Nr. 2 SGB III");
  });

  it("ebenso mit Krankengeld ab dem 16. und beim Stundenlohn mit den Stunden davor", () => {
    const krankengeld = gerechnet(rechne({}, 11, kurz, { fehlzeiten: [{ art: "leistung", von: "2026-11-16", bis: null }] }));
    expect(krankengeld).toMatchObject({ brutto: 750_00, svTage: 15, steuertage: 30, sv: { kurzarbeit: { soll: 3_000_00, ist: 2_250_00 } } });
    // 168 Stunden im November zu 20 €: 44 gearbeitet, 44 fallen aus, 80 liegen vor dem Eintritt
    const stunden = lohnposten("stunden", LOHNARTEN.stunden, { satz: null, menge: 44_00, betrag: null }, 20_00);
    if (!stunden.ok) throw new Error(stunden.meldung);
    const lohn = { stundenlohn: 20_00, monatsgehalt: 3_466_67, eintritt: "2026-11-16" };
    const a = gerechnet(rechne(lohn, 11, { ...kurz, ohneLohn: 80_00 }, { posten: [stunden.posten] }));
    expect(a.sv.kurzarbeit).toMatchObject({ soll: 3_360_00, ist: 2_480_00, fehlt: 880_00 });
    expect(rechne(lohn, 11, kurz, { posten: [stunden.posten] })).toMatchObject({ ok: false, meldung: expect.stringContaining("fehlen die Arbeitsstunden") });
  });

  it("lehnt Teilmonate über der Grenze der Rentenversicherung ab", () => {
    expect(rechne({ monatsgehalt: 9_000_00, eintritt: "2026-11-16" }, 11, kurz)).toMatchObject({
      ok: false,
      meldung: expect.stringContaining("nur in ganzen Monaten"),
    });
  });
});

describe("Feiertagslohn in Höhe des Kurzarbeitergeldes (§ 2 Abs. 2 EFZG)", () => {
  it("Tischler mit 38,5 Stunden und Kurzarbeit am Montag, Pfingstmontag 2026 (Haufe, Praxis-Beispiele Kurzarbeitergeld, Nr. 11)", () => {
    const posten = (key: "stunden" | "feiertagslohn", menge: number) => {
      const r = lohnposten(key, LOHNARTEN[key], { satz: null, menge, betrag: null }, 15_35);
      if (!r.ok) throw new Error(r.meldung);
      return r.posten;
    };
    // 21 Tage zu 7,7 Stunden: 15 gearbeitet, 1. Mai und Himmelfahrt voll bezahlt, drei Montage fallen aus, dazu Pfingstmontag
    const a = gerechnet(
      rechne(
        { stundenlohn: 15_35, monatsgehalt: 2_560_89 },
        5,
        { ...KUG, ausfall: 23_10, feiertag: 7_70, sollStunden: 161_70 },
        {
          posten: [posten("stunden", 115_50), posten("feiertagslohn", 15_40)],
        },
      ),
    );
    // Als fiele der Feiertag aus: 1.078,20 € aus 2.480 € und 905,35 € aus 2.000 €, davon 7,7 von 30,8 Stunden
    const feiertag = a.bestandteile.find((b) => b.lohnart === "feiertagslohn_kug")!;
    expect(feiertag).toMatchObject({ betrag: 43_21, menge: 7_70, steuerpflichtig: true, svPflichtig: true });
    expect(a.brutto).toBe(2_009_32 + 43_21);
    // Das Kurzarbeitergeld der Agentur mit dem vollen Lohn für den Feiertag: 1.078,20 € und 948,90 € aus 2.120 €
    expect(a.sv.kurzarbeit).toMatchObject({ soll: 2_482_11, ist: 2_127_52, ausfall: 23_10, feiertag: 7_70, kug: 129_30 });
    // Rente vom ganzen Lohn 2 × 190,89 €; die Person trägt 9,3 % von 2.009,32 €, der Betrieb auch ihren Teil aus dem Feiertag
    const { fiktiv } = a.sv;
    expect(a.sv.rv).toEqual({ an: 186_87, ag: 2 * 190_89 - 186_87 + fiktiv!.beitraege.rv });
    expect(a.sv.av).toEqual({ an: 26_12, ag: 2 * 26_68 - 26_12 });
    const buchung = lohnBuchung(
      { ...a, art: "beschaeftigt", svArbeitnehmer: a.sv.arbeitnehmer, svArbeitgeber: a.sv.arbeitgeber, pauschsteuer: 0 },
      "SKR03",
      "gmbh",
    );
    expect(buchung.ok && buchung.lines.find((l) => l.account === "4110")).toMatchObject({ debit: 2_052_53 });
  });

  it("nimmt beim Gehalt die Stunden heraus und zahlt dafür den Anteil", () => {
    // 176 Stunden, alles fällt aus, 16 davon an Feiertagen: Ist-Entgelt ist ihr voller Lohn 3.000 € × 16 / 176
    const a = gerechnet(rechne({}, 4, { ...KUG, ausfall: 160_00, feiertag: 16_00, sollStunden: 176_00 }));
    // Tabelle: 1.261,20 € und 134,40 € aus 280 €
    expect(a.sv.kurzarbeit).toMatchObject({ soll: 3_000_00, ist: 272_73, kug: 1_126_80 });
    // 1.261,20 € × 16 / 176
    expect(a.brutto).toBe(114_65);
    expect([a.sv.arbeitnehmer, a.auszahlung]).toEqual([0, a.brutto + a.sv.kurzarbeit!.kug]);
  });
});
