import { monatsname } from "../lohnabrechnung/index.ts";
import { datumText } from "../sv-meldeportal/index.ts";

/*
 * Dokumentarten der Personalakte mit Kürzel für den Dateinamen und Aufbewahrung (docs/lohn-personalakte.md). Entgeltunterlagen
 * nach § 8 BVV sind seit 2027 elektronisch zu führen (https://www.gesetze-im-internet.de/beitrvv/__8.html).
 */

export const AKTE_KATEGORIEN = {
  vertrag: "Einstellung und Vertrag",
  laufend: "Während der Beschäftigung",
  person: "Lohn, für die Person",
  betrieb: "Lohn, für die Firma",
  ersatz: "Krankheit und Erstattung",
  ende: "Ende der Beschäftigung",
  sonstiges: "Sonstiges",
} as const;
export type AkteKategorie = keyof typeof AKTE_KATEGORIEN;

/**
 * Wie lange ein Dokument bleibt:
 * - entgelt: Entgeltunterlage, bis zum Ablauf des Jahres nach der letzten Betriebsprüfung (§ 28f Abs. 1 SGB IV) und mindestens
 *   sechs Jahre wie das Lohnkonto (§ 41 Abs. 1 Satz 9 EStG)
 * - ende3: drei Jahre nach dem Jahr des Austritts, solange Ansprüche geltend zu machen sind (§§ 195, 199 BGB)
 * - jahre4: vier Jahre nach dem Jahr, so lange lässt sich eine Erstattung fordern (§ 6 AAG)
 * - jahre3: drei Jahre nach dem Jahr; danach fehlt meist der Grund, es zu behalten (Art. 17 DSGVO)
 */
export type Aufbewahrung = "entgelt" | "ende3" | "jahre4" | "jahre3";

interface AkteArtDaten {
  label: string;
  /** Anfang des Dateinamens, wie Prüfer ihn kennen */
  kurz: string;
  kategorie: AkteKategorie;
  frist: Aufbewahrung;
  /** Das Dokument gilt ab einem Tag, für einen Monat oder für ein Jahr */
  zeit: "tag" | "monat" | "jahr";
}

const art = (label: string, kurz: string, kategorie: AkteKategorie, frist: Aufbewahrung, zeit: AkteArtDaten["zeit"] = "tag"): AkteArtDaten => ({
  label,
  kurz,
  kategorie,
  frist,
  zeit,
});

export const AKTE_ARTEN = {
  arbeitsvertrag: art("Arbeitsvertrag", "Arb-Vertrag", "vertrag", "entgelt"),
  personalbogen: art("Personalfragebogen", "Personalbogen", "vertrag", "entgelt"),
  bewerbung: art("Bewerbung", "Bewerbung", "vertrag", "ende3"),
  unterweisung: art("Unterweisung, Belehrung", "Unterweisung", "vertrag", "ende3"),
  aufenthalt: art("Staatsangehörigkeit, Aufenthaltstitel", "Aufenthalt", "vertrag", "entgelt"),
  sofortmeldung: art("Sofortmeldung", "Sofortmeldung", "vertrag", "entgelt"),
  kv_nachweis: art("Nachweis der Krankenversicherung", "KV-Nachweis", "vertrag", "entgelt"),
  kassenmitgliedschaft: art("Mitgliedsbescheinigung der Krankenkasse", "KK-Mitglied", "vertrag", "entgelt"),
  rv_befreiung: art("Antrag auf Befreiung von der Rentenversicherung", "RV-Befreiung", "laufend", "entgelt"),
  rv_verzicht: art("Verzicht auf Versicherungsfreiheit, Aufhebung der Befreiung", "RV-Verzicht", "laufend", "entgelt"),
  weitere_jobs: art("Erklärung über weitere Beschäftigungen", "Weitere-Jobs", "laufend", "entgelt"),
  elternschaft: art("Nachweis der Elternschaft und Kinder", "Elternschaft", "laufend", "entgelt"),
  studium: art("Studien- oder Schulbescheinigung", "Studium", "laufend", "entgelt"),
  statusfeststellung: art("Statusfeststellung, Bescheid der Krankenkasse", "Status", "laufend", "entgelt"),
  pkv: art("Bescheinigung der privaten Krankenversicherung", "PKV", "laufend", "entgelt", "jahr"),
  arbeitszeit: art("Aufzeichnung der Arbeitszeit", "Arb-Zeit", "laufend", "entgelt", "monat"),
  a1: art("Entsendung, A1-Bescheinigung", "A1", "laufend", "entgelt"),
  verzicht: art("Lohnverzicht, Pflegezeit, Vereinbarung zum Lohn", "Vereinbarung", "laufend", "entgelt"),
  pfaendung: art("Pfändung, Abtretung", "Pfaendung", "laufend", "entgelt"),
  abmahnung: art("Abmahnung", "Abmahnung", "laufend", "jahre3"),
  entgeltabrechnung: art("Entgeltabrechnung", "Lohn", "person", "entgelt", "monat"),
  lstb: art("Lohnsteuerbescheinigung", "LStB", "person", "entgelt", "jahr"),
  meldebescheinigung: art("Meldung zur Sozialversicherung", "SV-Meldung", "person", "entgelt"),
  lohnkonto: art("Lohnkonto", "Lohnkonto", "betrieb", "entgelt", "jahr"),
  svprotokoll: art("Protokoll aus dem SV-Meldeportal", "SV-Protokoll", "betrieb", "entgelt"),
  krankmeldung: art("Krankmeldung, Abfrage bei der Krankenkasse", "eAU", "ersatz", "jahre4"),
  entgeltbescheinigung: art("Verdienstbescheinigung für Krankengeld und andere Leistungen", "Entgeltbesch", "ersatz", "entgelt"),
  erstattung: art("Erstattung U1 und U2", "Erstattung", "ersatz", "entgelt", "monat"),
  kuendigung: art("Kündigung, Aufhebungsvertrag", "Kuendigung", "ende", "entgelt"),
  arbeitsbescheinigung: art("Arbeitsbescheinigung für die Agentur für Arbeit", "Arb-Besch", "ende", "entgelt"),
  zeugnis: art("Arbeitszeugnis", "Zeugnis", "ende", "ende3"),
  sonstiges: art("Sonstiges", "Sonstiges", "sonstiges", "ende3"),
} as const satisfies Record<string, AkteArtDaten>;

export type AkteArt = keyof typeof AKTE_ARTEN;
export const AKTE_ART_KEYS = Object.keys(AKTE_ARTEN) as AkteArt[];
/** Entstehen in OpenBuch; hochladen lassen sie sich trotzdem, etwa aus der Zeit vor dem Umstieg */
export const AKTE_ERZEUGT: readonly AkteArt[] = ["entgeltabrechnung", "lohnkonto", "lstb", "meldebescheinigung", "svprotokoll"];

const UMLAUTE: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue", ß: "ss" };

/** Nur a bis z, Ziffern und Bindestriche: Der Name übersteht jedes Dateisystem und jedes ZIP-Programm */
const teil = (text: string): string =>
  text
    .normalize("NFC")
    .replace(/[äöüÄÖÜß]/g, (z) => UMLAUTE[z]!)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * Dateiname für die Betriebsprüfung: Kürzel, Personalnummer, Name und Zeit, etwa „Arb-Vertrag-1-Beispiel_Lena-09-2026.pdf“.
 * `zeit` ist ein Tag, ein Monat oder ein Jahr (JJJJ-MM-TT, JJJJ-MM, JJJJ)
 */
export function akteDateiname(d: { art: AkteArt; personalnummer: number; vorname: string; nachname: string; zeit: string; endung: string }): string {
  const [jahr, monat] = d.zeit.split("-");
  const stand = monat ? `${monat}-${jahr}` : jahr;
  return `${AKTE_ARTEN[d.art].kurz}-${d.personalnummer}-${teil(d.nachname)}_${teil(d.vorname)}-${stand}.${d.endung}`;
}

/** „15.09.2026“, „März 2026“ oder „2026“ */
export function akteZeitText(zeit: string): string {
  const [jahr, monat, tag] = zeit.split("-");
  if (!monat) return zeit;
  return tag ? datumText(zeit) : monatsname(Number(jahr), Number(monat));
}
