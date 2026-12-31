export interface Unterseite {
  unter: string;
  to: string;
  label: string;
  keywords: string;
  keywordsEinzelunternehmen?: string;
}

/** Seiten unter Lohn für die Suche (navigation.ts) */
export const LOHN_UNTERSEITEN: readonly Unterseite[] = [
  {
    unter: "/lohn",
    to: "/lohn/abwesenheiten",
    label: "Abwesenheiten und Urlaub",
    keywords: "Urlaub krank Krankmeldung Elternzeit Mutterschutz Resturlaub Urlaubskonto Kalender Fehlzeiten",
  },
  {
    unter: "/lohn",
    to: "/lohn/erstattungen",
    label: "Erstattungen der Krankenkasse",
    keywords: "Umlage U1 U2 AAG Lohnfortzahlung Mutterschaft Zuschuss Beschäftigungsverbot Antrag Erstattung",
  },
  {
    unter: "/lohn",
    to: "/lohn/unfallversicherung",
    label: "Unfallversicherung",
    keywords: "Berufsgenossenschaft BG Gefahrtarif Gefahrtarifstelle Gefahrklasse Lohnnachweis UV Jahresmeldung Arbeitsstunden",
  },
  {
    unter: "/lohn",
    to: "/lohn/pruefung",
    label: "Prüfungen beim Lohn",
    keywords: "Lohnsteuer-Außenprüfung DLS Digitale LohnSchnittstelle Betriebsprüfung Rentenversicherung euBP Beitragsabrechnung Lohnkonten Prüfer",
  },
  {
    unter: "/lohn",
    to: "/lohn/personalakte",
    label: "Personalakte",
    keywords: "Unterlagen Dokumente Mitarbeiter Personalfragebogen Bescheinigung Aufbewahrung Kündigung",
  },
  {
    unter: "/lohn",
    to: "/lohn/einrichten",
    label: "Lohn einrichten",
    keywords: "Betriebsnummer Berufsgenossenschaft Vorlagen Personalfragebogen erster Mitarbeiter einstellen",
  },
  { unter: "/lohn", to: "/lohn/elstam", label: "Steuermerkmale (ELStAM)", keywords: "Steuerklasse Steuer-ID anmelden abmelden Kinderfreibetrag Kirchensteuer" },
  {
    unter: "/lohn",
    to: "/lohn/journal",
    label: "Lohnjournal",
    keywords: "Lohnliste Lohnübersicht Brutto Netto alle Mitarbeiter Monat Jahr Arbeitgeberanteil Personalkosten Kostenstelle",
  },
  { unter: "/lohn", to: "/lohn/korrekturen", label: "Lohnkorrekturen", keywords: "Lohn korrigieren rückwirkend Nachzahlung Überzahlung neu berechnen" },
  { unter: "/lohn", to: "/lohn/buchungen", label: "Lohnbuchungen", keywords: "Lohnbüro Steuerberater Lohnjournal Buchungsbeleg DATEV Lohn buchen Gehälter" },
  {
    unter: "/lohn",
    to: "/lohn/ausland",
    label: "Beschäftigte mit Wohnsitz im Ausland",
    keywords: "Grenzgänger Doppelbesteuerungsabkommen DBA Freistellungsbescheinigung Schweiz Gre-1 Gre-3 Auslandstätigkeitserlass A1 Entsendung",
  },
  {
    unter: "/lohn",
    to: "/lohn/kurzarbeit",
    label: "Kurzarbeit",
    keywords: "Kurzarbeitergeld KUG Arbeitsausfall Agentur für Arbeit Kug-Nummer Abrechnungsliste Leistungsantrag Ausfallstunden",
  },
  {
    unter: "/lohn",
    to: "/lohn/ende",
    label: "Lohn beenden oder umziehen",
    keywords: "Betrieb schließen Betriebsaufgabe Insolvenz letzte Beschäftigung Programmwechsel Lohnbüro wechseln abmelden Grund 36 71 72 UV05 UV06 UV08",
  },
];
