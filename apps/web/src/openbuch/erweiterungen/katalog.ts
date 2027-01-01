import type { SettingsArea } from "../../lib/settings-areas.ts";

/* Alles, womit sich OpenBuch verbinden lässt, für Einstellungen › Erweiterungen. Den Stand je Verbindung liest modules/erweiterungen. */

export const KATEGORIEN = {
  bank: "Bank und Zahlungen",
  verkauf: "Shops und Marktplätze",
  belege: "Belege",
  automatik: "Automatisierung",
  kontakte: "Kontakte und E-Mail",
} as const;
export type Kategorie = keyof typeof KATEGORIEN;

export type Ziel =
  | { to: "/einstellungen"; search: { bereich: SettingsArea }; hash?: string }
  | { to: "/einstellungen/webshops" | "/einstellungen/belegordner" | "/einstellungen/amazon-business" | "/einstellungen/online-zahlung" }
  | { to: "/bank/qonto" }
  | { to: "/bank/verbinden/$anbieter"; params: { anbieter: string } };

type Eintrag = {
  id: string;
  name: string;
  kategorie: Kategorie;
  text: string;
  /** Womit man es noch sucht */
  stichworte?: string;
  /** Wo man es einrichtet und verwaltet */
  ziel: Ziel;
  /** Was nach dem Trennen gilt */
  danach: string;
};

const bank = (hash?: string): Ziel => ({ to: "/einstellungen", search: { bereich: "bank" }, ...(hash ? { hash } : {}) });
const ki: Ziel = { to: "/einstellungen", search: { bereich: "ki" } };
const dienstleister = (anbieter: string): Ziel => ({ to: "/bank/verbinden/$anbieter", params: { anbieter } });

const UMSAETZE_BLEIBEN = "OpenBuch löscht den Zugang und ruft nichts mehr ab. Umsätze und Buchungen bleiben.";
const TOKEN_ENDET = "Der Zugang gilt sofort nicht mehr. Was darüber schon in OpenBuch steht, bleibt.";

export const KATALOG = [
  {
    id: "enablebanking",
    name: "Bankkonto über Enable Banking",
    kategorie: "bank",
    text: "Umsätze von Bankkonten täglich abrufen.",
    stichworte: "PSD2 Sparkasse Volksbank N26 ING Commerzbank Online-Banking",
    ziel: bank(),
    danach: "OpenBuch beendet die Freigabe und ruft nichts mehr ab. Umsätze und Buchungen bleiben.",
  },
  {
    id: "fints",
    name: "Bankkonto über FinTS",
    kategorie: "bank",
    text: "Umsätze ohne Dienst dazwischen direkt von der Bank abrufen.",
    stichworte: "HBCI Sparkasse Volksbank Online-Banking PIN TAN",
    ziel: bank(),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "vivid",
    name: "Vivid",
    kategorie: "bank",
    text: "Umsätze des Geschäftskontos täglich abrufen.",
    ziel: bank(),
    danach: `${UMSAETZE_BLEIBEN} Lösch den Schlüssel danach auch bei Vivid.`,
  },
  {
    id: "qonto",
    name: "Qonto",
    kategorie: "bank",
    text: "Umsätze des Geschäftskontos und die Belege dazu abrufen.",
    stichworte: "Geschäftskonto Belegdateien",
    ziel: { to: "/bank/qonto" },
    danach: "OpenBuch löscht den Zugang und ruft nichts mehr ab. Umsätze und Belege bleiben. Lösch den Schlüssel danach auch bei Qonto.",
  },
  {
    id: "paypal",
    name: "PayPal",
    kategorie: "bank",
    text: "Zahlungen und Gebühren abrufen und Kunden Rechnungen online bezahlen lassen.",
    stichworte: "Zahlungsdienstleister Kundenportal",
    ziel: dienstleister("paypal"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "stripe",
    name: "Stripe",
    kategorie: "bank",
    text: "Zahlungen, Gebühren und Auszahlungen abrufen und Kunden Rechnungen online bezahlen lassen.",
    stichworte: "Zahlungsdienstleister Kreditkarte Kundenportal",
    ziel: dienstleister("stripe"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "mollie",
    name: "Mollie",
    kategorie: "bank",
    text: "Zahlungen, Gebühren und Auszahlungen abrufen und Kunden Rechnungen online bezahlen lassen.",
    stichworte: "Zahlungsdienstleister Kreditkarte Kundenportal",
    ziel: dienstleister("mollie"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "sumup",
    name: "SumUp",
    kategorie: "bank",
    text: "Kartenzahlungen, Gebühren und Auszahlungen abrufen.",
    stichworte: "Zahlungsdienstleister Kartenlesegerät Kasse EC",
    ziel: dienstleister("sumup"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "gocardless",
    name: "GoCardless",
    kategorie: "bank",
    text: "Lastschriften, Gebühren und Auszahlungen abrufen.",
    stichworte: "Zahlungsdienstleister SEPA Einzug",
    ziel: dienstleister("gocardless"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "klarna",
    name: "Klarna",
    kategorie: "bank",
    text: "Auszahlungen mit Zahlungen, Gebühren und Erstattungen abrufen oder als Datei importieren.",
    stichworte: "Zahlungsdienstleister Rechnungskauf Ratenkauf Sofort",
    ziel: dienstleister("klarna"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "pleo",
    name: "Pleo",
    kategorie: "bank",
    text: "Ausgaben der Firmenkarten, Guthaben und Belege dazu abrufen.",
    stichworte: "Firmenkarte Kreditkarte Auslagen Belegdateien",
    ziel: dienstleister("pleo"),
    danach: "OpenBuch löscht den Zugang und ruft nichts mehr ab. Umsätze und Belege bleiben. Lösch den Schlüssel danach auch bei Pleo.",
  },
  {
    id: "pliant",
    name: "Pliant",
    kategorie: "bank",
    text: "Umsätze und Guthaben eines Kartenkontos abrufen.",
    stichworte: "Firmenkarte Kreditkarte",
    ziel: dienstleister("pliant"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "woocommerce",
    name: "WooCommerce",
    kategorie: "verkauf",
    text: "Bestellungen werden Rechnungen oder Sammelbelege, Erstattungen Korrekturen.",
    stichworte: "WordPress Webshop Onlineshop One-Stop-Shop",
    ziel: { to: "/einstellungen/webshops" },
    danach: "OpenBuch löscht den Zugang und holt keine Bestellungen und Zahlungen mehr. Belege und Umsätze bleiben.",
  },
  {
    id: "shopify",
    name: "Shopify",
    kategorie: "verkauf",
    text: "Bestellungen werden Rechnungen oder Sammelbelege, Auszahlungen passen zur Bank.",
    stichworte: "Webshop Onlineshop Shopify Payments One-Stop-Shop",
    ziel: { to: "/einstellungen/webshops" },
    danach: "OpenBuch löscht den Zugang und holt keine Bestellungen und Zahlungen mehr. Belege und Umsätze bleiben.",
  },
  {
    id: "shopware",
    name: "Shopware",
    kategorie: "verkauf",
    text: "Bestellungen werden Rechnungen oder Sammelbelege, Erstattungen Korrekturen.",
    stichworte: "Shopware 6 Cloud Webshop Onlineshop One-Stop-Shop",
    ziel: { to: "/einstellungen/webshops" },
    danach: "OpenBuch löscht den Zugang und holt keine Bestellungen und Zahlungen mehr. Belege und Umsätze bleiben.",
  },
  {
    id: "epages",
    name: "ePages",
    kategorie: "verkauf",
    text: "Bestellungen werden Rechnungen oder Sammelbelege, Gutschriften Korrekturen.",
    stichworte: "Strato IONOS Telekom Webshop Onlineshop One-Stop-Shop",
    ziel: { to: "/einstellungen/webshops" },
    danach: "OpenBuch löscht den Zugang und holt keine Bestellungen und Zahlungen mehr. Belege und Umsätze bleiben.",
  },
  {
    id: "etsy",
    name: "Etsy",
    kategorie: "verkauf",
    text: "Verkäufe, Gebühren und Auszahlungen abrufen.",
    stichworte: "Marktplatz",
    ziel: bank("etsy"),
    danach: "OpenBuch ruft nichts mehr ab. Umsätze, Buchungen und dein Etsy-Schlüssel bleiben, zum Wiederverbinden genügt eine Anmeldung.",
  },
  {
    id: "ebay",
    name: "eBay",
    kategorie: "verkauf",
    text: "Verkäufe, Gebühren und Auszahlungen abrufen.",
    stichworte: "Marktplatz",
    ziel: dienstleister("ebay"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "amazon",
    name: "Amazon",
    kategorie: "verkauf",
    text: "Abrechnungen deines Verkäuferkontos abrufen, mit Gebühren und Auszahlungen.",
    stichworte: "Marktplatz Seller Central SP-API FBA",
    ziel: bank("amazon"),
    danach: UMSAETZE_BLEIBEN,
  },
  {
    id: "googleplay",
    name: "Google Play",
    kategorie: "verkauf",
    text: "Umsatzberichte deiner Apps monatlich abrufen.",
    stichworte: "App Store Android",
    ziel: bank("stores"),
    danach: "OpenBuch löscht den Zugang und holt keine Berichte mehr. Berichte und Buchungen bleiben.",
  },
  {
    id: "appstore",
    name: "App Store",
    kategorie: "verkauf",
    text: "Umsatzberichte deiner Apps monatlich abrufen.",
    stichworte: "Apple iOS App Store Connect",
    ziel: bank("stores"),
    danach: "OpenBuch löscht den Zugang und holt keine Berichte mehr. Berichte und Buchungen bleiben.",
  },
  {
    id: "postfach",
    name: "Postfach für Belege",
    kategorie: "belege",
    text: "Rechnungen aus einem E-Mail-Postfach holen.",
    stichworte: "E-Mail IMAP Microsoft 365 Outlook Gmail",
    ziel: { to: "/einstellungen", search: { bereich: "email" } },
    danach: "OpenBuch löscht den Zugang und sieht nicht mehr ins Postfach. Belege und Mails bleiben.",
  },
  {
    id: "ordner",
    name: "Ordner auf dem Server",
    kategorie: "belege",
    text: "Belege aus einem Ordner holen, etwa vom Scanner.",
    stichworte: "Netzlaufwerk NAS Freigabe Scan überwachter Ordner",
    ziel: { to: "/einstellungen/belegordner" },
    danach: "OpenBuch sieht nicht mehr in den Ordner. Belege und Dateien bleiben.",
  },
  {
    id: "webdav",
    name: "Nextcloud und WebDAV",
    kategorie: "belege",
    text: "Belege aus einem Ordner in der Cloud holen.",
    stichworte: "ownCloud Synology Cloud Ordner",
    ziel: { to: "/einstellungen/belegordner" },
    danach: "OpenBuch löscht den Zugang und sieht nicht mehr in den Ordner. Belege und Dateien bleiben.",
  },
  {
    id: "onedrive",
    name: "OneDrive",
    kategorie: "belege",
    text: "Belege aus einem Ordner in OneDrive holen.",
    stichworte: "Microsoft 365 Cloud Ordner Scan",
    ziel: { to: "/einstellungen/belegordner" },
    danach: "OpenBuch sieht nicht mehr in den Ordner. Mit dem letzten Ordner dort löscht es auch die Anmeldung. Belege und Dateien bleiben.",
  },
  {
    id: "googledrive",
    name: "Google Drive",
    kategorie: "belege",
    text: "Belege aus einem Ordner in Google Drive holen.",
    stichworte: "Google Workspace Cloud Ordner Scan",
    ziel: { to: "/einstellungen/belegordner" },
    danach: "OpenBuch sieht nicht mehr in den Ordner. Mit dem letzten Ordner dort löscht es auch die Anmeldung. Belege und Dateien bleiben.",
  },
  {
    id: "dropbox",
    name: "Dropbox",
    kategorie: "belege",
    text: "Belege aus einem Ordner in Dropbox holen.",
    stichworte: "Cloud Ordner Scan",
    ziel: { to: "/einstellungen/belegordner" },
    danach: "OpenBuch sieht nicht mehr in den Ordner. Mit dem letzten Ordner dort löscht es auch die Anmeldung. Belege und Dateien bleiben.",
  },
  {
    id: "amazon-business",
    name: "Amazon Business",
    kategorie: "belege",
    text: "Rechnungen zu deinen Einkäufen täglich als Belege holen.",
    stichworte: "Einkauf Bestellungen Eingangsrechnung",
    ziel: { to: "/einstellungen/amazon-business" },
    danach: "OpenBuch löscht den Zugang und holt keine Rechnungen mehr. Belege bleiben.",
  },
  {
    id: "paperless",
    name: "Paperless-ngx",
    kategorie: "belege",
    text: "Festgeschriebene Belege automatisch im Dokumentenarchiv ablegen, auch in einem anderen.",
    stichworte: "Dokumentenarchiv DMS Ablage Papra ecoDMS",
    ziel: { to: "/einstellungen", search: { bereich: "export" }, hash: "ablage-heading" },
    danach: "OpenBuch schickt keine Belege mehr dorthin. Was schon im Archiv liegt, bleibt.",
  },
  {
    id: "n8n",
    name: "n8n",
    kategorie: "automatik",
    text: "Eigene Abläufe anstoßen, wenn in OpenBuch etwas passiert.",
    stichworte: "Webhook Zapier Make Workflow",
    ziel: ki,
    danach: "OpenBuch meldet nichts mehr an diesen Ablauf, und ein Token gilt sofort nicht mehr.",
  },
  {
    id: "mcp",
    name: "KI-Assistenten (MCP)",
    kategorie: "automatik",
    text: "Einen KI-Assistenten Zahlen lesen und Entwürfe vorbereiten lassen.",
    stichworte: "Claude ChatGPT Assistent Connector",
    ziel: ki,
    danach: TOKEN_ENDET,
  },
  {
    id: "api",
    name: "Eigene Programme (REST-API)",
    kategorie: "automatik",
    text: "Eigene Programme und Skripte Daten lesen und schreiben lassen.",
    stichworte: "Schnittstelle Token OpenAPI",
    ziel: ki,
    danach: TOKEN_ENDET,
  },
  {
    id: "kimai",
    name: "Kimai",
    kategorie: "automatik",
    text: "Erfasste Zeiten über die API übernehmen und abrechnen.",
    stichworte: "Zeiterfassung Toggl Stunden",
    ziel: ki,
    danach: TOKEN_ENDET,
  },
  {
    id: "carddav",
    name: "Adressbuch (CardDAV)",
    kategorie: "kontakte",
    text: "Kontakte auf dem Handy und in der Mail-App.",
    stichworte: "iPhone Android Thunderbird DAVx5 Outlook",
    ziel: ki,
    danach: TOKEN_ENDET,
  },
  {
    id: "mailkonto",
    name: "Versand über Google oder Microsoft",
    kategorie: "kontakte",
    text: "Rechnungen und andere E-Mails aus deinem eigenen Postfach senden.",
    stichworte: "Gmail Workspace Outlook Microsoft 365 SMTP Anmeldung",
    ziel: { to: "/einstellungen", search: { bereich: "email" } },
    danach: "OpenBuch sendet darüber keine E-Mails mehr. Gesendete bleiben.",
  },
] as const satisfies readonly Eintrag[];

export type ErweiterungId = (typeof KATALOG)[number]["id"];
export type Erweiterung = Omit<Eintrag, "id"> & { id: ErweiterungId };
export const ERWEITERUNGEN: readonly Erweiterung[] = KATALOG;

const klein = (text: string) => text.toLocaleLowerCase("de-DE");

/** Alle Wörter der Suche stehen in Name, Text, Kategorie oder Stichworten */
export function erweiterungPasst(e: Erweiterung, suche: string): boolean {
  const text = klein([e.name, e.text, KATEGORIEN[e.kategorie], e.stichworte ?? ""].join(" "));
  return klein(suche)
    .split(/\s+/)
    .every((wort) => text.includes(wort));
}
