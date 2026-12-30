import type { Cents } from "../money.ts";
import type { TripKind } from "../trip-log.ts";

/*
 * Fahrtenbuch für die Lohnsteuer-Außenprüfung: Digitale LohnSchnittstelle (DLS), Teil Fahrtenbuch, Datensatzbeschreibung 2027.1 des
 * BZSt. Aufzeichnungen ab dem 1.1.2027 aus Vor- und Nebensystemen des Lohns sind so bereitzustellen (§ 4 Abs. 2a, § 8 Abs. 3 LStDV).
 * Reihenfolge und Namen der Felder sind vorgegeben, auch „FB_Bermerkung“ und „FB_Kontakt_E-Mail“. Leere Datumsfelder heißen
 * „00.00.0000“, alle anderen bleiben leer (Fragen und Antworten 2027.1, Nr. 1, 2 und 7).
 */

export const DLS_FAHRTENBUCH_VERSION = "2027.1";
export const DLS_FAHRTENBUCH_AB = 2027;

/** Feld:Typ mit t Text, d Datum, z Zeit und bei Zahlen die Nachkommastellen */
const FELDER = {
  FB_Programminfo: `
    FB_Softwarehersteller:t FB_Softwarebezeichnung:t FB_Version:t FB_Strasse_Nr:t FB_PLZ:t FB_Ort:t FB_Kontakt_Tel:t
    FB_Kontakt_E-Mail:t FB_FBS_Version:t DLS_Version:t`,
  FB_Firmenstammdaten: `
    FB_AG_St_Nr:t FB_Fi_St_Nr:t FB_AG_Name:t FB_AG_Strasse_Nr:t FB_AG_PLZ:t FB_AG_Ort:t FB_Jahr:0`,
  FB_Fahrerstammdaten: `
    FB_Fahrer_ID:t FB_Pers_Nr:t FB_Steuer_ID:t FB_Jahr:0 FB_Guelt_Dat:d FB_Fahrer_Vorname:t FB_Fahrer_Nachname:t
    FB_Fahrer_Titel:t FB_Geb_Dat:d FB_Fahrer_HW_Str_Nr:t FB_Fahrer_HW_PLZ:t FB_Fahrer_HW_Ort:t FB_Fahrer_HW_Land:t
    FB_Fahrer_NW_Str_Nr:t FB_Fahrer_NW_PLZ:t FB_Fahrer_NW_Ort:t FB_Fahrer_NW_Land:t FB_Werk_Fahrer_Str_Nr:t
    FB_Werk_Fahrer_PLZ:t FB_Werk_Fahrer_Ort:t`,
  FB_Fahrzeugstammdaten: `
    FB_Fahrer_ID:t FB_Pers_Nr:t FB_FIN:t FB_Fzg_KZ:t FB_Fzg_Art:t FB_Antr_Art:t FB_Fzg_Mod:t FB_EZ_Dat:d FB_Ansch_Dat:d
    FB_Ansch_Art:0 FB_BLP:2 FB_OTA:2 FB_Halter_Name:t FB_Halter_Vorname:t FB_Akku_Kap:t FB_Akku_RW:0 FB_CO2_Emission:0
    FB_AK_Fzg:2`,
  FB_Bewegungsdaten: `
    FB_Fahrer_ID:t FB_Pers_Nr:t FB_FIN:t FB_Fahrt_ID:t FB_Fahrt_ID_zus_Fahrt:t FB_Jahr_Beg:0 FB_Start_Dat:d FB_Start_Zeit:z
    FB_Start_Ort:t FB_Start_PLZ:t FB_Start_Str_Nr:t FB_Start_GPS:t FB_Jahr_Ende:0 FB_End_Dat:d FB_End_Zeit:z FB_End_Ort:t
    FB_End_PLZ:t FB_End_Str_Nr:t FB_End_GPS:t FB_Art_Fahrt:0 FB_Start_km:3 FB_Ziel_km:3 FB_Fahrt_km:3 FB_Anlass_Fahrt:t
    FB_GeschP:t FB_GeschP_Ort:t FB_GeschP_PLZ:t FB_GeschP_Str_Nr:t FB_Dauer:z FB_Tacho_man:3 FB_Abweich_Proz:2 FB_Erf_Dat:d
    FB_Aend_Dat:d FB_Aend_Zeit:z FB_Festschr_Dat:d FB_Bermerkung:t`,
  FB_Fahrzeugkosten: `
    FB_Fahrer_ID:t FB_Pers_Nr:t FB_FIN:t FB_Jahr:0 FB_Kost_Art:0 FB_OTA_Zeit:0 FB_Bel_Nr:0 FB_Bel_Dat:d FB_Bu_Text:t
    FB_Nettobetrag:2 FB_Bruttobetrag:2 FB_USt_Betrag:2 FB_USt_Satz:2 FB_Km_Stand_Werkst:3`,
  FB_Tankdaten: `
    FB_Fahrer_ID:t FB_Pers_Nr:t FB_FIN:t FB_Jahr:0 FB_Fahrt_ID:t FB_Tank_Dat:d FB_Tank_ID:t FB_KM_Stand:3 FB_Menge_TS:3
    FB_Einheit:0 FB_Betrag:2 FB_Ust_Satz:2 FB_Betankung:0`,
} as const;

export type DlsDatei = keyof typeof FELDER;
type FeldTyp = "t" | "d" | "z" | "0" | "2" | "3";
type Werte = Record<string, string | number | null>;

export const dlsFelder = (datei: DlsDatei): { name: string; typ: FeldTyp }[] =>
  FELDER[datei]
    .trim()
    .split(/\s+/)
    .map((feld) => {
      const ende = feld.lastIndexOf(":");
      return { name: feld.slice(0, ende), typ: feld.slice(ende + 1) as FeldTyp };
    });

export interface DlsFahrer {
  personalnummer: string;
  steuerId: string;
  vorname: string;
  nachname: string;
  geburtsdatum: string;
  strasse: string;
  plz: string;
  ort: string;
  /** Beschäftigt seit, JJJJ-MM-TT; davor gelten die Stammdaten nicht */
  eintritt: string;
}

export interface DlsFahrt {
  id: string;
  kind: TripKind;
  startDate: string;
  endDate: string;
  startKm: number;
  endKm: number;
  destination: string;
  detour: string;
  purpose: string;
  partner: string;
  /** Tag und Uhrzeit der Erfassung in Deutschland; seitdem ist die Zeile fest */
  erfasst: { tag: string; zeit: string };
  /** Storno: die Kennung der aufgehobenen Fahrt */
  storniert: string | null;
}

/** Schlüssel des Feldes FB_Ansch_Art */
export const DLS_ANSCHAFFUNG = { sonstiges: 0, kauf: 1, leasing: 2, miete: 3 } as const;

/** Ein Wagen bei einem Fahrer; nach einem Fahrerwechsel steht er bei jedem mit dessen Fahrten */
export interface DlsFahrzeug {
  fahrer: DlsFahrer;
  fin: string;
  kennzeichen: string;
  modell: string;
  fahrzeugart: string;
  kraftstoffcode: string;
  erstzulassung: string | null;
  besitzAb: string | null;
  anschaffung: keyof typeof DLS_ANSCHAFFUNG;
  listenpreis: Cents | null;
  akku: string;
  reichweite: number | null;
  co2: number | null;
  fahrten: readonly DlsFahrt[];
}

export interface DlsFahrtenbuch {
  jahr: number;
  software: { hersteller: string; name: string; version: string };
  firma: { name: string; strasse: string; plz: string; ort: string; steuernummer: string; lohnsteuernummer: string };
  fahrzeuge: readonly DlsFahrzeug[];
}

/** FB_Art_Fahrt; die Familienheimfahrt steht im Fahrtenbuch zusammen mit den Wegen zur Betriebsstätte, der bloße Kilometerstand ist keine Fahrt */
const ART: Record<TripKind, number | null> = { betrieblich: 1, privat: 2, betriebsstaette: 3, stand: null };

const deutschesDatum = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

function feldText(typ: FeldTyp, wert: string | number | null | undefined): string {
  if (typ === "d") return wert ? deutschesDatum(String(wert)) : "00.00.0000";
  if (wert === null || wert === undefined) return "";
  return typ === "2" || typ === "3" ? Number(wert).toFixed(Number(typ)).replace(".", ",") : String(wert);
}

/** Text nach RFC 4180 mit Semikolon und Formelschutz wie `toCsv`; Zeilenumbrüche werden Leerzeichen, weil jede Zeile ein Datensatz ist */
const csvFeld = (text: string) => {
  const flach = text.replace(/[\r\n\t]+/g, " ").replace(/^(?=[=+\-@])/, "'");
  return /[;"]/.test(flach) ? `"${flach.replaceAll('"', '""')}"` : flach;
};

function csv(datei: DlsDatei, zeilen: readonly Werte[]): string {
  const felder = dlsFelder(datei);
  const inhalt = zeilen.map((werte) => felder.map(({ name, typ }) => csvFeld(feldText(typ, werte[name]))).join(";"));
  return `${[felder.map((f) => f.name).join(";"), ...inhalt].join("\r\n")}\r\n`;
}

const fahrerId = ({ personalnummer }: DlsFahrer) => ({ FB_Fahrer_ID: personalnummer, FB_Pers_Nr: personalnummer });

/**
 * Eine Fahrt oder ihr Storno. Der stornierte Datensatz bleibt stehen, das Storno ist ein neuer, vollständiger mit derselben Kennung, null
 * gefahrenen Kilometern und Zeitstempel (Fragen und Antworten, Nr. 11).
 */
function bewegung(f: DlsFahrzeug, t: DlsFahrt): Werte {
  const stand = t.kind === "stand";
  const bemerkung = [t.detour && `Umweg: ${t.detour}`, stand && "Kilometerstand, keine Fahrt", t.storniert && "Storniert, zählt nicht mit"];
  return {
    ...fahrerId(f.fahrer),
    FB_FIN: f.fin,
    FB_Fahrt_ID: t.storniert ?? t.id,
    FB_Jahr_Beg: Number(t.startDate.slice(0, 4)),
    FB_Start_Dat: t.startDate,
    FB_Jahr_Ende: Number(t.endDate.slice(0, 4)),
    FB_End_Dat: t.endDate,
    FB_End_Ort: t.destination,
    FB_Art_Fahrt: ART[t.kind],
    FB_Start_km: t.startKm,
    FB_Ziel_km: t.endKm,
    FB_Fahrt_km: t.storniert ? 0 : t.endKm - t.startKm,
    FB_Anlass_Fahrt: t.purpose,
    FB_GeschP: t.partner,
    FB_Tacho_man: stand ? t.endKm : null,
    FB_Erf_Dat: t.erfasst.tag,
    FB_Aend_Dat: t.storniert ? t.erfasst.tag : null,
    FB_Aend_Zeit: t.storniert ? t.erfasst.zeit : null,
    FB_Festschr_Dat: t.erfasst.tag,
    FB_Bermerkung: bemerkung.filter(Boolean).join("; "),
  };
}

/** Die sieben Dateien eines Jahres. Kosten und Tankvorgänge führt das Fahrtenbuch nicht: Ihre Dateien haben nur die Kopfzeile. */
export function dlsFahrtenbuch(d: DlsFahrtenbuch): { datei: DlsDatei; csv: string }[] {
  const { firma, software, jahr } = d;
  const fahrer = [...new Map(d.fahrzeuge.map((f) => [f.fahrer.personalnummer, f.fahrer])).values()];
  const beginn = `${jahr}-01-01`;
  const zeilen: Record<DlsDatei, Werte[]> = {
    FB_Programminfo: [
      {
        FB_Softwarehersteller: software.hersteller,
        FB_Softwarebezeichnung: software.name,
        FB_Version: software.version,
        FB_FBS_Version: DLS_FAHRTENBUCH_VERSION,
        DLS_Version: DLS_FAHRTENBUCH_VERSION,
      },
    ],
    FB_Firmenstammdaten: [
      {
        FB_AG_St_Nr: firma.lohnsteuernummer,
        // „Steuernummer der Firma falls abweichend von FB_AG_St_Nr“
        FB_Fi_St_Nr: firma.steuernummer === firma.lohnsteuernummer ? "" : firma.steuernummer,
        FB_AG_Name: firma.name,
        FB_AG_Strasse_Nr: firma.strasse,
        FB_AG_PLZ: firma.plz,
        FB_AG_Ort: firma.ort,
        FB_Jahr: jahr,
      },
    ],
    FB_Fahrerstammdaten: fahrer.map((f) => ({
      ...fahrerId(f),
      FB_Steuer_ID: f.steuerId,
      FB_Jahr: jahr,
      FB_Guelt_Dat: f.eintritt > beginn ? f.eintritt : beginn,
      FB_Fahrer_Vorname: f.vorname,
      FB_Fahrer_Nachname: f.nachname,
      FB_Geb_Dat: f.geburtsdatum,
      FB_Fahrer_HW_Str_Nr: f.strasse,
      FB_Fahrer_HW_PLZ: f.plz,
      FB_Fahrer_HW_Ort: f.ort,
      FB_Werk_Fahrer_Str_Nr: firma.strasse,
      FB_Werk_Fahrer_PLZ: firma.plz,
      FB_Werk_Fahrer_Ort: firma.ort,
    })),
    FB_Fahrzeugstammdaten: d.fahrzeuge.map((f) => ({
      ...fahrerId(f.fahrer),
      FB_FIN: f.fin,
      FB_Fzg_KZ: f.kennzeichen,
      FB_Fzg_Art: f.fahrzeugart,
      FB_Antr_Art: f.kraftstoffcode,
      FB_Fzg_Mod: f.modell,
      FB_EZ_Dat: f.erstzulassung,
      FB_Ansch_Dat: f.besitzAb,
      FB_Ansch_Art: DLS_ANSCHAFFUNG[f.anschaffung],
      FB_BLP: f.listenpreis === null ? null : f.listenpreis / 100,
      FB_Akku_Kap: f.akku,
      FB_Akku_RW: f.reichweite,
      FB_CO2_Emission: f.co2,
    })),
    FB_Bewegungsdaten: d.fahrzeuge.flatMap((f) => f.fahrten.map((t) => bewegung(f, t))),
    FB_Fahrzeugkosten: [],
    FB_Tankdaten: [],
  };
  return (Object.keys(FELDER) as DlsDatei[]).map((datei) => ({ datei, csv: csv(datei, zeilen[datei]) }));
}
