import { ANREDE_STANDARD, BELEG_PLATZHALTER } from "../beleg-platzhalter.ts";
import type { PlaceholderCatalog } from "../placeholders.ts";
import { anredeText, type Belegsprache, type Personenname } from "./personenname.ts";

/* {anrede}, {vorname} und {nachname} in jeder E-Mail-Vorlage */

const GRUPPE = "Kunde und Firma";

export const ANREDE_PLATZHALTER = {
  anrede: { label: "Persönliche Anrede", group: GRUPPE, description: `etwa „Sehr geehrte Frau Muster“; ohne Angabe „${ANREDE_STANDARD}“` },
  vorname: { label: "Vorname", group: GRUPPE, description: "des Ansprechpartners, sonst des Kunden; leer ohne Angabe" },
  nachname: { label: "Nachname", group: GRUPPE, description: "des Ansprechpartners, sonst des Kunden; leer ohne Angabe" },
} as const satisfies PlaceholderCatalog;

/** Wer schreibt und an wen, gleich in jeder Vorlage zu einem Beleg */
export const BETEILIGTE_PLATZHALTER = {
  kunde: BELEG_PLATZHALTER.kunde,
  kundennummer: BELEG_PLATZHALTER.kundennummer,
  ansprechpartner: BELEG_PLATZHALTER.ansprechpartner,
  firma: { label: "Dein Firmenname", group: GRUPPE },
  marke: { label: "Marke", group: GRUPPE, description: "aus dem Markenprofil des Belegs, ohne Marke dein Firmenname" },
  absender: { label: "Name der versendenden Person", group: GRUPPE, description: "leer bei automatischem Versand" },
} as const satisfies PlaceholderCatalog;

/** Hängt die drei an jeden Katalog */
export const mitAnrede = <K extends string, T extends Record<K, PlaceholderCatalog>>(kataloge: T) =>
  Object.fromEntries(Object.entries<PlaceholderCatalog>(kataloge).map(([gruppe, katalog]) => [gruppe, { ...katalog, ...ANREDE_PLATZHALTER }])) as {
    [G in keyof T]: T[G] & typeof ANREDE_PLATZHALTER;
  };

interface Angeredet {
  anrede?: string;
  person?: Personenname | null;
}

/**
 * Wie die E-Mail anfängt und wen sie nennt: die Person am Beleg, ohne gewählte der Kunde. Hinterlegte Anrede, sonst aus Anrede und
 * Nachname, sonst die neutrale der Sprache. Eine Person ohne Anrede bekommt nicht die des Kunden (anredeVon).
 */
export function mailAnrede(kunde: (Angeredet & { ansprechpartner?: Angeredet }) | null | undefined, sprache: Belegsprache = "de") {
  const wer = kunde?.ansprechpartner ?? kunde;
  return {
    anrede: anredeText(wer, sprache) || (sprache === "en" ? "Dear Sir or Madam" : ANREDE_STANDARD),
    vorname: wer?.person?.vorname ?? "",
    nachname: wer?.person?.nachname ?? "",
  };
}
