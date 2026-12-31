import type { Millis } from "../../invoice.ts";
import type { Cents } from "../../money.ts";
import type { Rechtsform } from "../../rechtsform.ts";
import { isKapitalgesellschaft, isPersonengesellschaft } from "../../rechtsform.ts";
import type { Mahlzeit } from "./saetze.ts";

/**
 * Wer gereist ist. „inhaber“: Einzelunternehmer oder Gesellschafter einer Personengesellschaft, abgerechnet als Betriebsausgabe gegen Einlage;
 * „gesellschafter“: Gesellschafter oder Geschäftsführer einer GmbH oder UG, bei der eG ein Mitglied, gegen das Verrechnungskonto; „mitarbeiter“: Beschäftigte.
 * Die beiden letzten rechnen nach den Regeln für Arbeitnehmer (§ 3 Nr. 16 EStG), der Inhaber nach § 4 Abs. 5 Satz 1 Nr. 5 EStG.
 */
export const REISENDE = { inhaber: "Du selbst", gesellschafter: "Gesellschafter oder Geschäftsführer", mitarbeiter: "Mitarbeiter" } as const;

export type Reisender = keyof typeof REISENDE;

/** Dasselbe, wie es in dieser Rechtsform heißt */
export function reisendeBezeichnung(reisender: Reisender, rechtsform: Rechtsform): string {
  if (reisender === "mitarbeiter") return REISENDE.mitarbeiter;
  if (rechtsform === "eg") return "Mitglied oder Vorstand";
  return isPersonengesellschaft(rechtsform) ? "Gesellschafter" : REISENDE[reisender];
}

export const REISENDER_KEYS = Object.keys(REISENDE) as [Reisender, ...Reisender[]];

export const reisenderErlaubt = (reisender: Reisender, rechtsform: Rechtsform): boolean =>
  reisender === "mitarbeiter" || (reisender === "gesellschafter") === isKapitalgesellschaft(rechtsform);

/** Rechnet nach den Regeln für Arbeitnehmer: Mahlzeiten kürzen, Übernachtung auch pauschal */
export const wieArbeitnehmer = (reisender: Reisender): boolean => reisender !== "inhaber";

/** Wo die Nacht nach einem Reisetag verbracht wurde und was dafür zählt */
export const NAECHTE_ARTEN = {
  beleg: "Hotel oder Unterkunft mit Rechnung",
  pauschale: "Unterkunft selbst bezahlt, Pauschbetrag",
  gestellt: "Kostenlos untergebracht",
  fahrzeug: "Im Fahrzeug",
} as const;

export type Nacht = keyof typeof NAECHTE_ARTEN;

export const NACHT_KEYS = Object.keys(NAECHTE_ARTEN) as [Nacht, ...Nacht[]];

export interface ReisetagAngabe {
  datum: string;
  /** Land oder Ort der Auslandspauschalen, das für den Tag maßgebend ist; leer = Deutschland */
  ort: string;
  /** Vom Betrieb gestellte oder bezahlte Mahlzeiten mit dem, was die Person selbst dazu gezahlt hat */
  mahlzeiten: Partial<Record<Mahlzeit, Cents>>;
  /** Nacht nach diesem Tag; am letzten Tag und ohne Übernachtung null */
  nacht: Nacht | null;
  /** Privater Tag einer gemischten Reise: keine Pauschale */
  privat: boolean;
}

export interface Reisefahrt {
  datum: string;
  strecke: string;
  km: Millis;
  /** Kennung aus kilometergeld.ts */
  fahrzeug: string;
}

/** Ausgaben ohne eigenen Beleg in OpenBuch; Rechnungen gehören unter „Ausgaben“, dort zählt auch ihre Vorsteuer */
export const REISEKOSTEN_ARTEN = {
  fahrkarte: "Fahrkarte, Flug, Taxi",
  unterkunft: "Unterkunft",
  nebenkosten: "Nebenkosten (Parken, Maut, Gepäck)",
} as const;

export type ReisekostenArt = keyof typeof REISEKOSTEN_ARTEN;

export const REISEKOSTEN_ART_KEYS = Object.keys(REISEKOSTEN_ARTEN) as [ReisekostenArt, ...ReisekostenArt[]];

export interface Reiseausgabe {
  datum: string;
  art: ReisekostenArt;
  text: string;
  betrag: Cents;
}

export interface Reise {
  reisender: Reisender;
  /** Tag „YYYY-MM-DD“ und Uhrzeit „HH:MM“, an denen die Person die Wohnung oder den Betrieb verlässt und zurückkommt */
  beginn: string;
  beginnZeit: string;
  ende: string;
  endeZeit: string;
  /** Mit Übernachtung; ohne geht es höchstens über Nacht bis zum nächsten Tag */
  uebernachtung: boolean;
  /** Minuten zwischendurch in Wohnung oder Betrieb; zählt nur ohne Übernachtung */
  unterbrechung: number;
  tage: readonly ReisetagAngabe[];
  /** Tätig am selben Einsatzort mindestens drei Tage je Woche seit diesem Tag; null, wenn die Dreimonatsfrist nicht läuft */
  einsatzortSeit: string | null;
  fahrten: readonly Reisefahrt[];
  ausgaben: readonly Reiseausgabe[];
}
