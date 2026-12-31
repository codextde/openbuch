import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import type { Bestandteil } from "../lohnabrechnung/typen.ts";
import { LOHNARTEN, type LohnartKey, lohnposten } from "../lohnarten.ts";
import { type DlsAbrechnung, dlsLohn, type DlsPerson } from "./dls-lohn.ts";
import { type DlsLohnDatei, dlsLohnFelder } from "./dls-lohn-felder.ts";

const stammdaten: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 2_000_00,
  eintritt: "2026-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 500,
  konfession: "rk",
  kv: { art: "gesetzlich", zusatzbeitrag: 245 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

const person: DlsPerson = {
  personalnummer: "1111",
  steuerId: "00000000000",
  vorname: "Erika",
  nachname: "Beispiel",
  geburtsname: "",
  titel: "",
  strasse: "Musterweg 1",
  plz: "12345",
  ort: "Musterstadt",
  geburtsdatum: "1990-05-04",
  iban: "",
  beschaeftigungen: [{ eintritt: "2026-01-01", austritt: null }],
  wochenstunden: 40_00,
  elstamAbruf: null,
  svNummer: "",
  personengruppe: "101",
  beitragsgruppen: "1111",
  taetigkeitsschluessel: "",
  krankenkasse: "",
  krankenkasseBetriebsnummer: "",
  staatsangehoerigkeit: "",
};

const teil = (lohnart: string | undefined, betrag: number, weiteres: Partial<Bestandteil> = {}): Bestandteil => ({
  bezeichnung: "Gehalt",
  betrag,
  laufend: true,
  steuerpflichtig: true,
  pauschalBesteuert: false,
  svPflichtig: true,
  gesamtbrutto: true,
  ...(lohnart ? { lohnart } : {}),
  ...weiteres,
});

const keine = { ag: 0, an: 0 };
/** Abrechnung nur mit den Beträgen, um die es im Beispiel geht */
const abrechnung = (monat: number, gehalt: number, werte: Partial<DlsAbrechnung> = {}): DlsAbrechnung => {
  const jahr = werte.jahr ?? 2027;
  const mm = String(monat).padStart(2, "0");
  return {
    jahr,
    monat,
    zahltag: `${jahr}-${mm}-28`,
    festgeschrieben: `${jahr}-${mm}-25T10:00:00.000Z`,
    storniert: null,
    anmeldung: { year: jahr, zeitraum: monat },
    person,
    stammdaten,
    bestandteile: [teil(undefined, gehalt)],
    sv: {
      personengruppe: "beschaeftigt",
      bemessung: { kvPv: 0, rvAv: 0, arbeitnehmer: null },
      kv: keine,
      kvZusatz: keine,
      pv: keine,
      rv: keine,
      av: keine,
      umlagen: { u1: 0, u2: 0, insolvenzgeld: 0 },
      pauschsteuer: 0,
      arbeitnehmer: 0,
      arbeitgeber: 0,
    } as DlsAbrechnung["sv"],
    steuerBrutto: gehalt,
    svBrutto: 0,
    pauschalBrutto: 0,
    netto: gehalt,
    auszahlung: gehalt - (werte.bestandteile ?? []).filter((b) => b.wirkung === "sachbezug").reduce((summe, b) => summe + b.betrag, 0),
    lohnsteuer: 0,
    soli: 0,
    kirchensteuer: 0,
    pauschsteuer: 0,
    steuertage: 30,
    ...werte,
  };
};

const export_ = (jahr: number, abrechnungen: DlsAbrechnung[], unterbrechungen: { personalnummer: string; von: string }[] = []) =>
  dlsLohn({
    jahr,
    software: { hersteller: "Test", name: "OpenBuch", version: "1.0" },
    arbeitgeber: {
      name: "Test GmbH",
      strasse: "Hauptstr. 1",
      plz: "12345",
      ort: "Musterstadt",
      steuernummer: "1121081508150",
      finanzamt: "Finanzamt Musterstadt",
      bundesland: "BE",
      betriebsnummer: "12345678",
    },
    abrechnungen,
    unterbrechungen,
    eigene: new Map([["eigen", { name: "Kita-Platz", basis: "frei", grundlage: "§ 3 Nr. 33 EStG" }]]),
  });

/** Datensätze einer Datei je Feldname; nur die gefragten Felder */
function saetze(dateien: ReturnType<typeof export_>, datei: DlsLohnDatei, felder: string[]): string[] {
  const [kopf = "", ...zeilen] = dateien
    .find((d) => d.datei === datei)!
    .csv.trimEnd()
    .split("\r\n");
  const namen = kopf.split(";");
  return zeilen.map((zeile) => {
    const werte = zeile.split(";");
    return felder.map((f) => werte[namen.indexOf(f)]).join(" ");
  });
}
const ZEIT = ["Abr_Jahr", "Abr_Mon", "Anm_Jahr", "Anm_Ztr"];

describe("Digitale LohnSchnittstelle, Lohn", () => {
  it("hat die Felder der Datensatzbeschreibung 2027.1 in ihrer Zahl", () => {
    const zahl = (datei: DlsLohnDatei) => dlsLohnFelder(datei).length;
    expect([
      zahl("Programminfo"),
      zahl("Arbeitgeberstammdaten"),
      zahl("Arbeitnehmerstammdaten"),
      zahl("Lohnartenstammdaten"),
      zahl("Lohnartenabrechnungsdaten"),
      zahl("Lohnkontendaten"),
      zahl("Sozialversicherungsdaten"),
    ]).toEqual([10, 9, 72, 41, 18, 78, 17]);
  });

  it("weist die Gehaltserhöhung ab Mai mit dem Unterschied aus (BZSt, Beispiele Rückrechnungen, 1.1)", () => {
    const juli = "2027-07-20T10:00:00.000Z";
    const dateien = export_(2027, [
      abrechnung(5, 2_000_00, { storniert: "2027-07-20" }),
      abrechnung(5, 2_100_00, { festgeschrieben: juli, zahltag: "2027-07-31", anmeldung: { year: 2027, zeitraum: 7 } }),
      abrechnung(7, 2_100_00, { zahltag: "2027-07-31" }),
    ]);
    expect(saetze(dateien, "Lohnartenabrechnungsdaten", [...ZEIT, "Abr_Zahl", "Zahl_Datum", "LA_Nr", "Betrag"])).toEqual([
      "2027 5 2027 5 1 28.05.2027 grundlohn 2000,00",
      "2027 5 2027 7 2 31.07.2027 grundlohn 100,00",
      "2027 7 2027 7 1 31.07.2027 grundlohn 2100,00",
    ]);
  });

  it("zeigt einen niedrigeren geldwerten Vorteil als negativen Unterschied (Beispiel 1.2)", () => {
    const wagen = (betrag: number, werte: Partial<DlsAbrechnung> = {}) =>
      abrechnung(5, 2_000_00, { bestandteile: [teil(undefined, 2_000_00), teil("dienstwagen", betrag, { wirkung: "sachbezug", sachbezug: "kfz" })], ...werte });
    const dateien = export_(2027, [wagen(400_00, { storniert: "2027-07-20" }), wagen(350_00, { festgeschrieben: "2027-07-20T10:00:00.000Z" })]);
    expect(saetze(dateien, "Lohnartenabrechnungsdaten", ["Abr_Zahl", "LA_Nr", "Betrag"])).toEqual([
      "1 grundlohn 2000,00",
      "1 dienstwagen 400,00",
      "1 sachbezug_abzug 400,00",
      "2 dienstwagen -50,00",
      "2 sachbezug_abzug -50,00",
    ]);
  });

  it("nennt eine Nachzahlung für Dezember in beiden Jahren (Beispiel 2)", () => {
    const abrechnungen = [
      abrechnung(12, 2_000_00, { jahr: 2026, storniert: "2027-02-10" }),
      abrechnung(12, 2_100_00, { jahr: 2026, festgeschrieben: "2027-02-10T10:00:00.000Z", zahltag: "2027-02-28", anmeldung: { year: 2027, zeitraum: 2 } }),
      abrechnung(2, 2_100_00),
    ];
    const zeilen = (jahr: number) => saetze(export_(jahr, abrechnungen), "Lohnkontendaten", ["Abr_Jahr", "Abr_Mon", "Abr_Zahl", "St_Brutto"]);
    expect(zeilen(2026)).toEqual(["2026 12 1 2000,00", "2026 12 2 100,00"]);
    expect(zeilen(2027)).toEqual(["2026 12 2 100,00", "2027 2 1 2100,00"]);
  });

  it("zählt Änderungen der Stammdaten und gibt sie an die Abrechnungen weiter (Beispiele Arbeitnehmerstammdaten, 1.1 und 1.2)", () => {
    const umgezogen = { ...person, strasse: "Neue Straße 2" };
    const klasse5 = { ...stammdaten, steuerklasse: 5 as const };
    const steuer = (monat: number, lohnsteuer: number, werte: Partial<DlsAbrechnung> = {}) =>
      abrechnung(monat, 2_000_00, { lohnsteuer, person: umgezogen, ...werte });
    const dateien = export_(2027, [
      steuer(1, 150_00, { person }),
      steuer(2, 150_00, { person }),
      steuer(3, 150_00),
      steuer(4, 150_00),
      steuer(5, 150_00, { storniert: "2027-07-20" }),
      steuer(5, 210_00, { stammdaten: klasse5, festgeschrieben: "2027-07-20T10:00:00.000Z" }),
      steuer(7, 210_00, { stammdaten: klasse5 }),
    ]);
    expect(saetze(dateien, "Arbeitnehmerstammdaten", ["Abr_Mon", "Aend_Zahl", "St_Kl"])).toEqual([
      "1 1 1",
      "2 1 1",
      "3 2 1",
      "4 2 1",
      "5 2 1",
      "5 3 5",
      "7 3 5",
    ]);
    expect(saetze(dateien, "Lohnkontendaten", ["Abr_Mon", "Aend_Zahl", "Abr_Zahl", "St_Brutto", "LSt_nach_JA"]).slice(4)).toEqual([
      "5 2 1 2000,00 150,00",
      "5 3 2 0,00 60,00",
      "7 3 1 2000,00 210,00",
    ]);
  });

  it("trennt geänderten Stundenlohn und geänderte Stunden (Fragen und Antworten, Nr. 18)", () => {
    const stunden = (menge: number, satz: number, werte: Partial<DlsAbrechnung> = {}) =>
      abrechnung(3, (menge * satz) / 100, { bestandteile: [teil("stunden", (menge * satz) / 100, { menge, satz })], ...werte });
    const dateien = export_(2027, [
      stunden(100_00, 20_00, { storniert: "2027-04-10" }),
      stunden(160_00, 22_00, { festgeschrieben: "2027-04-10T10:00:00.000Z" }),
    ]);
    expect(saetze(dateien, "Lohnartenabrechnungsdaten", ["Abr_Zahl", "Z_Einheit", "Z_Menge", "Z_Basis", "Z_Prozent", "Betrag"])).toEqual([
      "1 Stunden 100,00 20,00 100,00 2000,00",
      "2 Stunden 100,00 2,00 100,00 200,00",
      "2 Stunden 60,00 22,00 100,00 1320,00",
    ]);
  });

  it("nennt die Lohnsteuer vor und nach dem Jahresausgleich (Fragen und Antworten, Nr. 19)", () => {
    const erstattung = teil("jahresausgleich", 50_00, {
      steuerpflichtig: false,
      svPflichtig: false,
      gesamtbrutto: false,
      wirkung: "netto",
      erstattung: { lohnsteuer: 50_00, soli: 0, kirchensteuer: 0 },
    });
    const dateien = export_(2027, [abrechnung(12, 4_000_00, { lohnsteuer: 500_00, bestandteile: [teil(undefined, 4_000_00), erstattung] })]);
    expect(saetze(dateien, "Lohnkontendaten", ["LSt_vor_JA", "LSt_nach_JA"])).toEqual(["500,00 450,00"]);
  });

  it("bucht ein Storno ohne neue Abrechnung als Unterschied zurück", () => {
    const dateien = export_(2027, [abrechnung(5, 2_000_00, { storniert: "2027-06-02" })]);
    expect(saetze(dateien, "Lohnkontendaten", ["Abr_Zahl", "Zahl_Datum", "St_Brutto", "Ausz_Betr", "St_Tage"])).toEqual([
      "1 28.05.2027 2000,00 2000,00 30",
      "2 02.06.2027 -2000,00 -2000,00 -30",
    ]);
  });

  it("gibt jeder Behandlung eine eigene Lohnart und nennt die Rechtsgrundlage (Beispiele Lohnartenstammdaten)", () => {
    const frei = { steuerpflichtig: false, svPflichtig: false };
    const dateien = export_(2027, [
      abrechnung(5, 2_000_00, {
        bestandteile: [
          teil(undefined, 2_000_00),
          teil("sonntagszuschlag", 100_00, frei),
          teil("sonntagszuschlag", 20_00),
          teil("fahrtkosten", 40_00, { ...frei, pauschal: { satz: 1500, lohnsteuer: 6_00, soli: 33, kirchensteuer: 0 } }),
          teil("sachgeschenk", 50_00, { ...frei, wirkung: "sachbezug", pauschal: { satz: 3000, lohnsteuer: 15_00, soli: 82, kirchensteuer: 0 } }),
          teil("eigen", 80_00, frei),
          teil("abfindung", 1_000_00, { laufend: false, svPflichtig: false }),
        ],
      }),
    ]);
    expect(saetze(dateien, "Lohnartenstammdaten", ["LA_Nr", "KZ_LSt_Anm", "Nr_e_LSt_Besch", "St_Brutto", "pausch_stfr_Grund"])).toEqual([
      "abfindung 0 3, 10 ja ",
      "eigen 0 0 nein § 3 Nr. 33 EStG",
      "fahrtkosten 0 18 nein § 40 Abs. 2 S. 2 Nr. 1 b EStG",
      "grundlohn 0 3 ja ",
      "pauschale_lohnsteuer 41 0 nein ",
      "pauschale_lohnsteuer_37b 44 0 nein ",
      "pauschaler_soli 49 0 nein ",
      "sachbezug_abzug 0 0 nein ",
      "sachgeschenk 0 0 nein § 37b Abs. 2 EStG",
      "sonntagszuschlag 0 0 nein § 3b Abs. 1 Nr. 2 EStG",
      "sonntagszuschlag-laufend 0 3 ja ",
    ]);
    const schluessel = saetze(dateien, "Lohnartenabrechnungsdaten", ["LA_Nr", "St_Schl", "PSt_Satz"]);
    expect(schluessel).toEqual(
      expect.arrayContaining(["sonntagszuschlag 1 ", "sonntagszuschlag-laufend 2 ", "fahrtkosten 4 15,00", "sachgeschenk 4 30,00", "abfindung 5 "]),
    );
    expect(saetze(dateien, "Lohnkontendaten", ["BMG_p_St", "P_LSt", "P_SolZ", "BMG_p_St37b", "P_LSt_37b", "p_AGL_FWA", "AL_mKj_Ent"])).toEqual([
      "40,00 6,00 1,15 50,00 15,00 40,00 1000,00",
    ]);
  });

  it("nennt Grenzgänger aus Frankreich im Feld GB, GB_FR gab es nur bis 2022 (DLS 2027.1)", () => {
    const frei = { ...stammdaten, ausland: { art: "dba", staat: "FR", grenzgaenger: true, fr: "FR1" } } as const;
    const felder = (jahr: number) => saetze(export_(jahr, [abrechnung(2, 1_000_00, { jahr, stammdaten: frei })]), "Lohnkontendaten", ["GB", "GB_FR"]);
    expect([felder(2022), felder(2026), felder(2027)]).toEqual([[" FR1"], ["FR1 "], ["FR1 "]]);
  });

  it("zählt den Großbuchstaben U im Monat, in dem die Unterbrechung beginnt, sonst im nächsten mit Lohn", () => {
    const dateien = export_(
      2027,
      [abrechnung(2, 1_000_00), abrechnung(5, 2_000_00)],
      [
        { personalnummer: "1111", von: "2027-02-10" },
        { personalnummer: "1111", von: "2027-03-01" },
      ],
    );
    expect(saetze(dateien, "Lohnkontendaten", ["Abr_Mon", "Anz_U"])).toEqual(["2 1", "5 1"]);
  });

  it("ergibt aus Brutto, Bezügen und Abzügen den Auszahlungsbetrag jeder Abrechnung", () => {
    const posten = (key: LohnartKey, betrag: number) => {
      const r = lohnposten(key, LOHNARTEN[key], { betrag, menge: null, satz: null }, null);
      if (!r.ok) throw new Error(r.meldung);
      return r.posten;
    };
    const jahresstand = {
      svTage: 120,
      arbeitslohn: 8_000_00,
      freibetrag: 0,
      hinzurechnung: 0,
      beitragspflichtig: { kv: 8_000_00, pv: 8_000_00, rvAv: 8_000_00 },
      einmalig: 0,
    };
    const faelle: Partial<LohnabrechnungEingabe>[] = [
      { posten: [posten("weihnachtsgeld", 1_000_00), posten("sachgeschenk", 50_00), posten("sachbezug50", 40_00), posten("fahrtkosten", 60_00)] },
      { posten: [posten("auslagen", 25_00), posten("abschlag", 500_00), posten("jobticket", 49_00), posten("nettoabzug", 30_00)] },
      {
        stammdaten: {
          ...stammdaten,
          kv: { art: "privat", basisbeitrag: 400_00, arbeitgeberzuschuss: 0, beitragKv: 450_00, beitragPv: 60_00 },
          monatsgehalt: 7_000_00,
        },
      },
      { stammdaten: { ...stammdaten, art: "minijob", monatsgehalt: 500_00, pauschsteuerSelbst: true } },
      { stammdaten: { ...stammdaten, dienstwagen: { listenpreis: 40_000_00, antrieb: "verbrenner", entfernungKm: 10, ab: "2026-01-01", bis: null } } },
      { posten: [posten("abschlag", 5_000_00)], vorschussOffen: 0 },
    ];
    for (const fall of faelle) {
      const e: LohnabrechnungEingabe = { jahr: 2026, monat: 5, stammdaten, bundesland: "BE", jahresstand, ...fall };
      const r = lohnabrechnung(e);
      if (!r.ok) throw new Error(r.meldung);
      const dateien = export_(2026, [abrechnung(5, 0, { ...r, jahr: 2026, stammdaten: e.stammdaten, pauschsteuer: r.sv.pauschsteuer, storniert: null })]);
      const arten = new Map(saetze(dateien, "Lohnartenstammdaten", ["LA_Nr", "Ges_Brutto", "NBA_Schl"]).map((z) => [z.split(" ")[0], z.split(" ").slice(1)]));
      const summe = saetze(dateien, "Lohnartenabrechnungsdaten", ["LA_Nr", "Betrag"]).reduce((s, z) => {
        const [nummer, betrag = "0"] = z.split(" ");
        const [brutto, nba] = arten.get(nummer)!;
        const cent = Math.round(Number(betrag.replace(",", ".")) * 100);
        return s + (brutto === "ja" || nba === "1" ? cent : nba === "2" ? -cent : 0);
      }, 0);
      expect(summe).toBe(r.auszahlung);
    }
  });
});
