import type { LohnStammdaten } from "../lohnabrechnung/index.ts";
import type { Cents } from "../money.ts";
import type { SvBeitraege } from "../sozialversicherung/index.ts";

/** Was die Ausfüllliste von einem Mitarbeiter braucht; der Stand, den eine Abrechnung festhält, passt dazu */
/** Zum Arbeitgeber verwandt oder mit ihm verheiratet, oder an der GmbH beteiligter Geschäftsführer (§ 28a Abs. 3 Satz 2 Nr. 1 d und e SGB IV) */
export type Verhaeltnis = "" | "familie" | "gesellschafter";

/** Seltene Angaben für Meldungen; sie fehlen, solange sie niemand eingetragen hat */
export interface Meldeangaben {
  verhaeltnis?: Verhaeltnis;
  /** Krankenkasse eines Minijobbers: Beiträge gehen an die Minijob-Zentrale, Krankmeldung und Krankengeld an sie */
  eigeneKasse?: string;
  eigeneKasseBetriebsnummer?: string;
}

export interface SvPerson {
  personalnummer: number;
  vorname: string;
  nachname: string;
  strasse: string;
  plz: string;
  ort: string;
  /** JJJJ-MM-TT */
  geburtsdatum: string;
  steuerId: string;
  svNummer: string;
  krankenkasse: string;
  krankenkasseBetriebsnummer: string;
  personengruppe: string;
  beitragsgruppen: string;
  taetigkeitsschluessel: string;
  lohn: LohnStammdaten;
  /** Angaben, die eine Meldung ohne Versicherungsnummer braucht (§ 5 Abs. 7 DEÜV) */
  angaben?: { geschlecht: string; geburtsname: string; geburtsort: string; geburtsland: string; staatsangehoerigkeit: string } & Meldeangaben;
  /** Eingang des Antrags auf Befreiung von der Rentenversicherungspflicht im Minijob */
  rvAntragAm?: string | null;
  /** Einzeln erfasste Kinder; ohne Angabe gelten die Merkmale der Pflegeversicherung in `lohn` */
  kinder?: readonly { vorname: string; geburtsdatum: string; nachweisAm: string | null }[] | null;
}

/** Was eine Meldung auslöst und in Stammdaten und Abrechnungen nicht steht */
export type AnlassArt = "leistung" | "elternzeit" | "dienst" | "unbezahlt" | "systemwechsel" | "a1" | "insolvenz";

export interface SvAnlass {
  id: string;
  art: AnlassArt;
  /** Erster Tag; beim Wechsel des Programms der erste Tag im neuen, bei der Insolvenz der Tag des Beschlusses oder der Freistellung */
  von: string;
  /** Letzter Tag; null, solange er nicht feststeht */
  bis: string | null;
  angaben: {
    /** Elternzeit mit mehr als geringfügiger Teilzeit im selben Betrieb */
    arbeitet?: boolean;
    /** Entsendung: Staat, Einsatzort mit Anschrift */
    staat?: string;
    stelle?: string;
    anschrift?: string;
    /** Insolvenz: ab `von` von der Arbeit freigestellt; sonst arbeitet die Person beim Insolvenzverwalter weiter */
    freigestellt?: boolean;
  };
}

/** Eine festgeschriebene, nicht stornierte Abrechnung mit dem Stand der Stammdaten, mit dem sie gerechnet ist */
export interface SvAbrechnung {
  jahr: number;
  monat: number;
  person: SvPerson;
  /** Sozialversicherungsbrutto des Monats (tatsächliches Entgelt); 0 für eine beitragsfreie Zahlung nach dem Austritt */
  svBrutto: Cents;
  /** Was nur in der Unfallversicherung Entgelt ist: steuerfreie Zuschläge für Nacht, Sonntag und Feiertag (§ 1 Abs. 2 SvEV) und Zahlungen nach dem Austritt */
  nurUnfall?: Cents;
  sv: SvBeitraege;
}

export interface Einzugsstelle {
  art: "krankenkasse" | "minijob-zentrale";
  name: string;
  /** Betriebsnummer, 8 Ziffern; leer, wenn sie in den Stammdaten fehlt */
  betriebsnummer: string;
}

/** Ein Feld zum Abtippen, wie es im Formular des SV-Meldeportals steht */
export interface Feld {
  name: string;
  /** Der Wert, wie er einzutragen ist; leer, wenn Haben ihn nicht kennt */
  wert: string;
  /** Schlüssel der Beitragsgruppe im Beitragsnachweis, z. B. 1000 */
  schluessel?: string;
  /** Erklärung oder warum der Wert fehlt */
  hinweis?: string;
  /** Pflichtangabe, die in den Stammdaten fehlt */
  fehlt?: boolean;
}

/** Ein Abschnitt des Formulars */
export interface Abschnitt {
  titel: string;
  felder: Feld[];
}

const zwei = (n: number) => String(n).padStart(2, "0");

/** Datum zum Abtippen, TT.MM.JJJJ */
export const datumText = (iso: string): string => iso.split("-").reverse().join(".");

/** Betrag zum Abtippen ohne Tausenderpunkt und Währung, z. B. „1234,56“ */
export function betragText(cents: Cents): string {
  const vorzeichen = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${vorzeichen}${Math.floor(abs / 100)},${zwei(abs % 100)}`;
}

/** „2026-11“ */
export const monatsschluessel = (jahr: number, monat: number): string => `${jahr}-${zwei(monat)}`;
