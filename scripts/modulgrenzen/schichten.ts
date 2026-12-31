/*
 * Reihenfolge der Module im Server, von unten nach oben. Ein Modul importiert nur Module, die vor ihm stehen; so kann
 * kein Ring entstehen (regel.ts). Ein neues Modul kommt über alle Module, die es importiert, und unter alle, die es
 * importieren. Passt ein Import nicht in die Reihenfolge, gehört meist der Code woanders hin (docs/architektur-module.md,
 * „Module im Server“).
 */
export const SCHICHTEN = [
  "webhooks",
  "zugang",
  "eigene-seiten",
  "abrufprotokoll",
  "tags",
  "unterlagen",
  "stammdaten",
  "eigene-konten",
  "kostenstellen",
  "elster",
  "betrieb",
  "mail",
  "konto",
  "austausch",
  "buchhaltung",
  "fahrtenbuch",
  "textebene",
  "kundenlinks",
  "rechnungen",
  "ablage",
  "leistungen",
  "weiterberechnung",
  "vollstaendigkeit",
  "umsatzsteuer",
  "oss",
  "lohn",
  "lohnbuero",
  "jahresabschluss",
  "bank",
  "belege",
  "sv-meldungen",
  "auswertungen",
  "gewinnermittlung",
  "koerperschaft",
  "ausschuettung",
  "jahreserklaerung",
  "umstellung",
  "finanzamt",
  "liquiditaet",
  "zahlungen",
  "verfahrensdoku",
  "archiv",
  "personalakte",
  "lohnpruefung",
  "protokoll",
  "datenimport",
  "instanzwechsel",
  "stores",
  "amazon",
  "etsy",
  "zahlungsdienstleister",
  "benachrichtigung",
  "online-zahlung",
  "kundenportal",
  "kontaktpflege",
  "firmen",
  "mcp",
  "api",
  "carddav",
] as const;

/**
 * Importe nach oben, die die Reihenfolge bewusst durchbrechen: je Datei unter modules/ das Modul, das sie importieren
 * darf, mit Grund. Jede Ausnahme ist ein Ring, der noch aufzulösen ist; neue kommen nur mit Zustimmung des Maintainers
 * dazu.
 */
export const AUSNAHMEN: readonly { datei: string; modul: string; grund: string }[] = [];
