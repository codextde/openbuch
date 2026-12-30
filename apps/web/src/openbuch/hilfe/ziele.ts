/**
 * Welche Seite der eingebauten Hilfe (/hilfe/, aus docs/) zu welcher Seite der App gehört: Datei in docs/ ohne .md, dazu der
 * Abschnitt. Unterseiten ohne eigene Zeile nehmen die der Seite darüber. apps/web/openbuch/hilfe.test.ts meldet Seiten ohne
 * Zeile und Ziele, die es in docs/ nicht gibt.
 */
export const HILFE_JE_SEITE: Readonly<Record<string, string>> = {
  "/": "uebersicht-karten",
  "/abschluss": "gmbh-abschluss",
  "/angebote": "angebote",
  "/angebote/$id": "angebote-versenden",
  "/angebote/neu": "angebote",
  "/anlagen": "anlagen",
  "/anlagen/fahrzeuge": "fahrtenbuch#fahrzeug-anlegen",
  "/anlagen/neu": "anlagen-uebernehmen",
  "/archiv": "umzug-exporte#unveränderlich-archiviert",
  "/artikel": "artikel",
  "/aufgaben": "aufgaben",
  "/auftragsbestaetigungen": "auftragsbestaetigungen",
  "/ausschuettungen": "gmbh-abschluss-ausschuettung",
  "/austausch": "austausch",
  "/auswertungen": "auswertungen",
  "/auswertungen/bwa": "bwa",
  "/auswertungen/bwa/ansichten": "bwa-ansichten",
  "/auswertungen/gewinn": "auswertungen-gewinn",
  "/auswertungen/kunden": "auswertungen-kunden",
  "/auswertungen/liquiditaet": "liquiditaet",
  "/auswertungen/liquiditaet/rueckblick": "liquiditaet-rueckblick",
  "/auswertungen/offene-posten": "auswertungen-posten-liste",
  "/auswertungen/planung": "bwa-planung",
  "/auswertungen/vertraege": "auswertungen-vertraege",
  "/auswertungen/vorpruefung": "umsatzsteuer-abgeben#vorprüfung",
  "/bank": "bank",
  "/bank/auszuege": "bank-kontoauszuege",
  "/bank/qonto": "bank-qonto",
  "/bank/regeln": "bank-abgleich#eigene-regeln",
  "/bank/toepfe": "bank-toepfe",
  "/bank/verbinden": "bank-zahlungsdienstleister",
  "/bank/verbindungen": "bank-konten",
  "/bank/wechsel": "bank-wechsel",
  "/belege": "belege",
  "/belege/$id": "belege-pruefen",
  "/belege/$id/seiten": "belege-dateien",
  "/belege/ohne-datei": "belege-ohne-rechnung",
  "/benachrichtigungen": "benachrichtigungen",
  "/buchungen": "buchhaltung-buchungen",
  "/buchungen/neu": "buchhaltung-manuell",
  "/csv-import": "csv-import",
  "/darlehen": "bank-darlehen",
  "/dauerbelege": "belege-dauerbelege",
  "/einrichtung": "einrichtung",
  "/einstellungen/gewinnermittlung": "einzelunternehmen-bilanz",
  "/einstellungen/kundenportal": "kundenportal",
  "/einstellungen/online-zahlung": "kundenportal-bezahlen",
  "/einstellungen/protokoll": "aenderungsprotokoll",
  "/einstellungen/umzug": "umzug",
  "/einstellungen/verfahrensdokumentation": "verfahrensdokumentation",
  "/exporte": "exporte",
  "/fahrtenbuch": "fahrtenbuch",
  "/finanzamt": "finanzamt",
  "/fristen": "fristen",
  "/gesellschafter": "personengesellschaft#gesellschafter-eintragen",
  "/gesellschafter/kapital": "personengesellschaft-kapital",
  "/gesellschafter/verteilung": "personengesellschaft-gewinn",
  "/gesellschafter/steuern": "personengesellschaft-steuern",
  "/jahreserklaerung": "jahreserklaerung",
  "/kasse": "kasse",
  "/kasse/tageseinnahme": "kasse-laden#tageseinnahme-eintragen",
  "/kasse/zaehlen": "kasse-zaehlen",
  "/kontakte": "kontakte",
  "/kontakte/$id": "kontakte-verlauf",
  "/kontakte/$id/konto": "kontakte-konto",
  "/kontakte/$id/offene-rechnungen": "rechnungen-raten#offene-rechnungen-senden",
  "/kontakte/neu": "kontakte-felder",
  "/kontakte/zusammenfuehren": "kontakte-aufraeumen#zwei-kontakte-zusammenführen",
  "/konten": "buchhaltung-konten",
  "/konten/kontakte": "buchhaltung-kontenplan#kunden-und-lieferanten",
  "/kontenplan": "buchhaltung-kontenplan",
  "/kontenplan/wechsel": "buchhaltung-kontenrahmen#wechsel-des-kontenrahmens",
  "/lastschriften": "rechnungen-lastschrift",
  "/leistungen": "leistungen",
  "/lieferscheine": "lieferscheine",
  "/lohn": "lohn",
  "/lohn/anmeldung": "lohn-steueranmeldung",
  "/lohn/bescheinigung": "lohn-bescheinigung",
  "/lohn/buchungen": "lohnbuero",
  "/lohn/krankenkassen": "lohn-krankenkassen",
  "/lohn/lohnarten": "lohn-bezuege#lohnarten",
  "/lohn/mitarbeiter": "lohn-mitarbeiter",
  "/lohn/umstieg": "lohn-umstieg",
  "/pauschalen": "pauschalen",
  "/rechnungen": "rechnungen-liste",
  "/rechnungen/$id": "rechnungen",
  "/rechnungen/$id/raten": "rechnungen-raten#ratenzahlung",
  "/rechnungen/einnahme": "rechnungen-ohne-rechnung",
  "/rechnungen/freigeben": "rechnungen-freigeben",
  "/rechnungen/gutschrift": "rechnungen-gutschrift",
  "/rechnungen/mahnwesen": "rechnungen-mahnen",
  "/rechnungen/neu": "rechnungen",
  "/rechnungen/wiederkehrend": "rechnungen-wiederkehrend",
  "/seiten": "eigene-seiten",
  "/steuerberatung": "steuerberatung",
  "/sv-meldeportal": "lohn-sv",
  "/teilen": "belege-hochladen",
  "/textbausteine": "rechnungen-texte#textbausteine",
  "/ueberweisungen": "ueberweisungen",
  "/ueberweisungen/bank": "ueberweisungen-senden",
  "/ueberweisungen/einstellungen": "ueberweisungen-senden#einschalten",
  "/ueberweisungen/erzeugt": "ueberweisungen#was-die-bank-ausgeführt-hat",
  "/ueberweisungen/vorlagen": "ueberweisungen#vorlagen",
  "/umsatzsteuer": "umsatzsteuer",
  "/umsatzsteuer/$zeitraum": "umsatzsteuer-abgeben",
  "/umsatzsteuer/aenderungen": "umsatzsteuer-abgeben#seit-der-meldung-geändert",
  "/umsatzsteuer/oss": "one-stop-shop",
  "/umsatzsteuer/zm": "umsatzsteuer-zm",
  "/zugang": "zugang",
};

/** Einstellungen: je Bereich (?bereich=…, src/lib/settings-areas.ts) */
export const HILFE_JE_BEREICH: Readonly<Record<string, string>> = {
  firma: "einrichtung-firmendaten",
  persoenlich: "einrichtung-firmendaten#persönliche-angaben",
  rechnungen: "einrichtung-nummern",
  belegtexte: "rechnungen-zahlung",
  gestaltung: "beleggestaltung",
  elster: "einrichtung-elster",
  email: "einrichtung-email",
  bank: "bank-verbinden",
  sicherheit: "einrichtung-konto",
  zugaenge: "steuerberatung#im-sso-modus",
  steuerberatung: "austausch#meine-steuerberatung",
  bereiche: "einrichtung-fragen#bereiche-ausblenden",
  konten: "buchhaltung-eigene-konten",
  stammdaten: "rechnungen-artikel#eigene-einheiten",
  lohn: "lohn-betrieb",
  waehrung: "belege-fremdwaehrung",
  ki: "ki-assistenten-einrichten",
  seiten: "eigene-seiten",
  import: "umzug",
  export: "exporte-jahresarchiv",
  betrieb: "installation-backup",
};

const teile = (pfad: string) => pfad.split("/").filter(Boolean);
const feste = (muster: readonly string[]) => muster.filter((teil) => !teil.startsWith("$")).length;
const MUSTER = Object.entries(HILFE_JE_SEITE)
  .map(([pfad, hilfe]) => ({ muster: teile(pfad), hilfe }))
  .filter(({ muster }) => muster.length > 0)
  .sort((a, b) => b.muster.length - a.muster.length || feste(b.muster) - feste(a.muster));

/** Seite der Hilfe zu einer Adresse der App, wie in den Listen oben; undefined, wenn keine passt */
export function hilfeSeiteZu(pathname: string, bereich?: string): string | undefined {
  const pfad = teile(pathname);
  if (pfad.length === 0) return HILFE_JE_SEITE["/"];
  if (pfad.length === 1 && pfad[0] === "einstellungen") return HILFE_JE_BEREICH[bereich ?? ""] ?? HILFE_JE_BEREICH.firma;
  return MUSTER.find(({ muster }) => muster.every((teil, i) => (teil.startsWith("$") ? pfad[i] !== undefined : teil === pfad[i])))?.hilfe;
}

/** Adresse in der Hilfe zu einem Ziel „seite#abschnitt“ */
export function hilfeAdresse(ziel: string): string {
  const [seite = "", abschnitt] = ziel.split("#");
  return `/hilfe/${seite === "index" ? "" : `${seite}.html`}${abschnitt ? `#${abschnitt}` : ""}`;
}
