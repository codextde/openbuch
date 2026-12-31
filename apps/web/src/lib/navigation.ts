import type { CustomPage } from "../server/modules/eigene-seiten/index.ts";
import { type SettingsArea, settingsAreas } from "./settings-areas.ts";
import {
  isPersonengesellschaft,
  ACCENT_PATTERN,
  gewinnermittlungImJahr,
  isKapitalgesellschaft,
  inkOnAccent,
  needsEdgeOnNav,
  type Gewinnermittlungsbeginn,
} from "@haben/core";
import type { IconName } from "../components/Icon.tsx";
import { STEUERBERATUNG_START, steuerberatungSieht } from "./rollen.ts";
import { withMode, type ModeId } from "./theme.ts";

/** Bedingungen, unter denen ein Menüpunkt der Hauptnavigation erscheint */
export interface NavBedingung {
  nurEinzelunternehmen?: true;
  nurKapitalgesellschaft?: true;
  nurPersonengesellschaft?: true;
  nurBilanz?: true;
  /** Erst mit dem ersten Mitarbeiter; ausgetretene zählen mit, ihre Ab- und Jahresmeldungen stehen noch an */
  nurMitMitarbeitern?: true;
}

export interface NavKontext {
  /** GmbH, UG oder eG */
  gesellschaft: boolean;
  bilanz: boolean;
  /** GbR (#639) und andere Personengesellschaften: Einlagen und Entnahmen je Gesellschafter, ohne Pauschalen */
  gbr?: boolean;
  /** Eingetragene Genossenschaft: Körperschaft ohne Ausschüttung nach GmbHG */
  eg?: boolean;
  hatMitarbeiter: boolean;
  /** Ausgeblendete Menüpunkte und Funktionen (#266, lib/bereiche.ts); fehlt = alle sichtbar */
  ausgeblendet?: readonly string[];
}

/** Navigation und Schnellsuche verwenden dieselben getrennten Rechtsform- und Bilanzbedingungen. */
export function navRechtsform(firma: Gewinnermittlungsbeginn, jahr: number): Pick<NavKontext, "gesellschaft" | "bilanz" | "gbr" | "eg"> {
  return {
    gesellschaft: isKapitalgesellschaft(firma.rechtsform),
    bilanz: gewinnermittlungImJahr(firma, jahr) === "bilanz",
    gbr: isPersonengesellschaft(firma.rechtsform),
    eg: firma.rechtsform === "eg",
  };
}

export function navLinkSichtbar(
  link: NavBedingung & { to?: string; fest?: true },
  { gesellschaft, bilanz, gbr, eg, hatMitarbeiter, ausgeblendet = [] }: NavKontext,
): boolean {
  if (link.to && !link.fest && ausgeblendet.includes(link.to)) return false;
  if ((gesellschaft || gbr) && link.nurEinzelunternehmen) return false;
  if ((!gesellschaft || eg) && link.nurKapitalgesellschaft) return false;
  if (!gbr && link.nurPersonengesellschaft) return false;
  if (!bilanz && link.nurBilanz) return false;
  return !(link.nurMitMitarbeitern && !hatMitarbeiter);
}

/** Die Gruppen mit den Menüpunkten, die navLinkSichtbar zeigt; eine Gruppe ohne sichtbaren Punkt fällt weg */
export function sichtbareNavGruppen(groups: readonly NavGroup[], kontext: NavKontext): NavGroup[] {
  return groups.map((group) => ({ ...group, links: group.links.filter((link) => navLinkSichtbar(link, kontext)) })).filter((group) => group.links.length > 0);
}

/** Zeichen der Firma in der Navigation (#504): Logo der Belege, „H“ in eigener Farbe oder null für das „H“ des Themes */
/** `kante`: helle Innenkante, wenn sich die Farbe in einem Theme nicht mit 3 : 1 von der Navigation abhebt */
export type NavMark = { logo: string } | { background: string; ink: "#FFFFFF" | "#000000"; kante: boolean } | null;

/**
 * Was die Navigation zeigt: das Logo, wenn es gewählt ist und es eins gibt (`logoSha256`), sonst die eigene Farbe mit
 * der Schrift nach dem höheren Kontrast. Die Prüfsumme in der Adresse lädt ein neues Logo, ohne dass ein Cache stört.
 */
export function navMark(setting: { color: string | null; logo: boolean }, logoSha256: string | null): NavMark {
  if (setting.logo && logoSha256) return { logo: `/api/kennzeichen?v=${logoSha256.slice(0, 16)}` };
  if (setting.color && ACCENT_PATTERN.test(setting.color))
    return { background: setting.color.toUpperCase(), ink: inkOnAccent(setting.color), kante: needsEdgeOnNav(setting.color) };
  return null;
}

/** Name der Firma unter „Haben“, damit man sieht, in welcher Instanz man bucht (#504); ohne Namen nichts */
export function firmaInNavigation(name: string): string | null {
  return name.trim() || null;
}

export interface NavLink extends NavBedingung {
  to: string;
  icon: IconName;
  label: string;
  /** Weitere Pfade, unter denen der Link als aktiv gilt, etwa eine Seite, die zu ihm gehört, aber nicht unter ihm liegt */
  auch?: readonly string[];
  /** Steht immer im Menü, Einstellungen › Bereiche blendet ihn nicht aus: Ohne ihn geht keine Buchhaltung (#266) */
  fest?: true;
}

const liegtUnter = (pathname: string, pfad: string) => pathname === pfad || pathname.startsWith(`${pfad}/`);

/**
 * Der eine aktive Link der Navigation: der, dessen Pfad (`to` oder `auch`) am genauesten zur Adresse passt. Ohne diese
 * Auswahl wäre auf /lieferscheine/… kein Link markiert, obwohl sie zu den Auftragsbestätigungen gehören.
 */
export function aktiverNavLink(pathname: string, gruppen: readonly NavGroup[]): string | null {
  let aktiv: string | null = null;
  let laenge = -1;
  for (const group of gruppen) {
    for (const link of group.links) {
      for (const pfad of [link.to, ...(link.auch ?? [])]) {
        if (pfad.length > laenge && liegtUnter(pathname, pfad)) {
          aktiv = link.to;
          laenge = pfad.length;
        }
      }
    }
  }
  return aktiv;
}

export interface NavGroup {
  label: string;
  /** Symbol des Flyout-Knopfs in der eingeklappten Seitenleiste */
  icon: IconName;
  /** Ein Satz in Klartext, was in der Gruppe liegt; steht im Flyout und unter der Seite in der Schnellsuche (#1253) */
  hinweis: string;
  links: readonly NavLink[];
}

/** Hauptnavigation nach Arbeitsbereichen; geteilt von Seitenleiste und Befehlspalette (#617) */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: "Verkauf",
    icon: "store",
    hinweis: "Was du anbietest und in Rechnung stellst, samt allem, was du dafür brauchst",
    links: [
      { to: "/angebote", icon: "quote", label: "Angebote" },
      { to: "/auftragsbestaetigungen", icon: "order-confirmation", label: "Auftragsbestätigungen" },
      { to: "/lieferscheine", icon: "delivery-note", label: "Lieferscheine" },
      { to: "/rechnungen", icon: "invoice", label: "Rechnungen", fest: true },
      { to: "/lastschriften", icon: "debit", label: "Lastschriften" },
      { to: "/kontakte", icon: "contacts", label: "Kontakte" },
      { to: "/aufgaben", icon: "task", label: "Aufgaben" },
      { to: "/artikel", icon: "article", label: "Artikel" },
      { to: "/leistungen", icon: "clock", label: "Zeiteinträge" },
      { to: "/textbausteine", icon: "textblock", label: "Textbausteine" },
    ],
  },
  {
    label: "Ausgaben",
    icon: "cart",
    hinweis: "Was du ausgibst, belegst und überweist",
    links: [
      { to: "/belege", icon: "receipt", label: "Belege", fest: true },
      { to: "/dauerbelege", icon: "repeat", label: "Dauerbelege" },
      { to: "/ueberweisungen", icon: "transfer", label: "Überweisungen" },
      // Pauschalen ersetzen Ausgaben des Inhabers, eine GmbH oder UG hat sie nicht
      { to: "/pauschalen", icon: "pauschale", label: "Pauschalen", nurEinzelunternehmen: true },
      { to: "/fahrtenbuch", icon: "route", label: "Fahrtenbuch" },
      { to: "/anlagen", icon: "assets", label: "Anlagen" },
    ],
  },
  {
    label: "Geld",
    icon: "wallet",
    hinweis: "Wo dein Geld liegt, auf der Bank und in der Kasse, und was du als Darlehen schuldest",
    links: [
      { to: "/bank", icon: "bank", label: "Bank", fest: true },
      { to: "/kasse", icon: "cash", label: "Kasse" },
      { to: "/darlehen", icon: "loan", label: "Darlehen" },
    ],
  },
  {
    label: "Personal",
    icon: "badge",
    hinweis: "Was deine Mitarbeiter bekommen und was du dafür an Lohnsteuer und Sozialversicherung meldest",
    links: [
      { to: "/lohn", icon: "payroll", label: "Lohn" },
      // Lohn bleibt immer sichtbar, dort entsteht der erste Mitarbeiter
      { to: "/sv-meldeportal", icon: "mail", label: "SV-Meldeportal", nurMitMitarbeitern: true },
    ],
  },
  {
    label: "Steuern",
    icon: "calculator",
    hinweis: "Was du dem Finanzamt meldest, was es dir schickt und bis wann",
    links: [
      { to: "/umsatzsteuer", icon: "vat", label: "Umsatzsteuer", fest: true },
      { to: "/jahreserklaerung", icon: "annual", label: "Jahreserklärung", fest: true },
      // Gewinnausschüttung und Kapitalertragsteuer gibt es nur für GmbH und UG
      { to: "/ausschuettungen", icon: "cash", label: "Ausschüttungen", nurKapitalgesellschaft: true },
      { to: "/finanzamt", icon: "mail", label: "Finanzamt" },
      { to: "/fristen", icon: "calendar", label: "Fristen" },
    ],
  },
  {
    label: "Buchhaltung",
    icon: "book",
    hinweis: "Wie deine Zahlen gebucht, ausgewertet, abgeschlossen und aufbewahrt werden",
    links: [
      { to: "/auswertungen", icon: "reports", label: "Auswertungen" },
      { to: "/buchungen", icon: "journal", label: "Buchungen" },
      { to: "/konten", icon: "ledger", label: "Konten" },
      // Abschluss folgt der Gewinnermittlung, Ausschüttungen dagegen der Rechtsform (#418).
      { to: "/abschluss", icon: "annual", label: "Jahresabschluss", fest: true, nurBilanz: true },
      { to: "/gesellschafter", icon: "contacts", label: "Gesellschafter", fest: true, nurPersonengesellschaft: true },
      { to: "/archiv", icon: "archive", label: "Archiv" },
      { to: "/austausch", icon: "share", label: "Austausch" },
    ],
  },
];

/**
 * Seiten unter einem Menüpunkt, die nicht im Menü stehen: Die Schnellsuche findet sie nach Namen und Fachwörtern, solange
 * ihr Menüpunkt sichtbar ist; `keywordsEinzelunternehmen` für Karten, die es nur dort gibt
 */
const UNTERSEITEN: readonly { unter: string; to: string; label: string; keywords: string; keywordsEinzelunternehmen?: string }[] = [
  { unter: "/auswertungen", to: "/auswertungen/bwa", label: "BWA", keywords: "Betriebswirtschaftliche Auswertung Kostenarten Betriebsergebnis" },
  { unter: "/auswertungen", to: "/auswertungen/kunden", label: "Kunden", keywords: "Umsatz je Kunde" },
  {
    unter: "/auswertungen",
    to: "/auswertungen/liquiditaet",
    label: "Liquidität",
    keywords: "Liquiditätsvorschau Kontostand Mindestbestand Szenario Rückblick Planposten Privatentnahme",
    keywordsEinzelunternehmen: "Steuer-Rücklage Steuerrücklage Steuern zurücklegen",
  },
  { unter: "/auswertungen", to: "/auswertungen/vertraege", label: "Verträge", keywords: "Vertrag Fixkosten feste Einnahmen Ausgaben" },
  { unter: "/auswertungen", to: "/auswertungen/vorpruefung", label: "Vorprüfung", keywords: "Monatscheck Monat vollständig fehlt offen" },
  { unter: "/auswertungen", to: "/auswertungen/gewinn", label: "EÜR und GuV", keywords: "Gewinn Verlust Überschuss Einnahmen Ausgaben Vorjahr" },
  { unter: "/auswertungen", to: "/auswertungen/offene-posten", label: "Offene Posten", keywords: "Forderungen Verbindlichkeiten OP-Liste fällig überfällig" },
  { unter: "/konten", to: "/konten/kontakte", label: "Salden je Kunde und Lieferant", keywords: "Debitoren Kreditoren Personenkonten Saldenliste" },
  { unter: "/konten", to: "/kontenplan", label: "Kontenplan", keywords: "Kontenrahmen SKR03 SKR04 Kontonummer Sachkonto Konto" },
  { unter: "/konten", to: "/kontenplan/wechsel", label: "Kontenrahmen wechseln", keywords: "SKR03 SKR04 umstellen" },
  { unter: "/auswertungen", to: "/auswertungen/planung", label: "Planung", keywords: "Plan Jahresplan Budget Soll-Ist" },
  { unter: "/umsatzsteuer", to: "/umsatzsteuer/oss", label: "One-Stop-Shop", keywords: "OSS EU Ausland Privatkunden Fernverkauf Versandhandel Zielland BZSt" },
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
  { unter: "/lohn", to: "/lohn/korrekturen", label: "Lohnkorrekturen", keywords: "Lohn korrigieren rückwirkend Nachzahlung Überzahlung neu berechnen" },
  { unter: "/lohn", to: "/lohn/buchungen", label: "Lohnbuchungen", keywords: "Lohnbüro Steuerberater Lohnjournal Buchungsbeleg DATEV Lohn buchen Gehälter" },
];

/** Navigation der Steuerberatung: nur lesen */
export const STEUERBERATUNG_NAV: readonly NavGroup[] = [
  {
    label: "Steuerberatung",
    icon: "briefcase",
    hinweis: "Zum Nachlesen da sind Auswertungen, Buchungen, Konten, Belege und Rechnungen",
    links: [
      { to: "/auswertungen", icon: "reports", label: "Auswertungen" },
      { to: "/buchungen", icon: "journal", label: "Buchungen" },
      { to: "/konten", icon: "ledger", label: "Konten" },
      { to: "/belege", icon: "receipt", label: "Belege" },
      { to: "/rechnungen", icon: "invoice", label: "Rechnungen" },
      { to: "/austausch", icon: "share", label: "Austausch" },
    ],
  },
];

/** Navigation von „vertrieb“ (#607) */
export const VERTRIEB_NAV: readonly NavGroup[] = [
  {
    label: "Verkauf",
    icon: "invoice",
    hinweis: "Angebote, Rechnungsentwürfe und Zeiteinträge",
    links: [
      { to: "/angebote", icon: "quote", label: "Angebote" },
      { to: "/rechnungen", icon: "invoice", label: "Rechnungen" },
      { to: "/leistungen", icon: "clock", label: "Zeiteinträge" },
      { to: "/zugang", icon: "settings", label: "Mein Zugang" },
    ],
  },
];

export interface SichtbareSeite {
  key: string;
  label: string;
  group: string;
  icon: IconName;
  to: string;
  params?: { id: string };
  externalTarget?: "_self" | "_blank";
  settingsArea?: SettingsArea;
  keywords?: string;
  /** Satz der Gruppe, nur bei Seiten der Navigation (#1253) */
  hinweis?: string;
}

export const vomBetreiber = (seite: EigeneSeiteNav) => seite.id.startsWith("betreiber-");

/**
 * `passesMode`: Link des Betreibers mit `mode = true`, er trägt den gewählten Modus in der Adresse (#3394).
 * `blocked`: liegt auf dem Hostnamen von Haben (`sharesHost`); Haben öffnet die Seite nicht, sondern erklärt es
 */
export type EigeneSeiteNav = Pick<CustomPage, "id" | "name" | "url" | "position" | "openMode"> & { passesMode?: true; blocked?: true };

/**
 * Gemeinsames Ziel für Menü, Einstellungen und Schnellsuche. Menü und Suche zeigen dazu ein Symbol (#3242). Mit
 * `passesMode` hängt ein Link des Betreibers den Modus an; ohne Wahl (`null`, Server-HTML) bleibt die Adresse nackt (#3394).
 */
export function eigeneSeiteZiel(seite: EigeneSeiteNav, modus: ModeId | null) {
  const url = seite.passesMode && modus ? withMode(seite.url, modus) : seite.url;
  switch (seite.blocked ? "frame" : seite.openMode) {
    case "new_tab":
      return { to: url, externalTarget: "_blank", icon: "external" } as const;
    case "same_tab":
      return { to: url, externalTarget: "_self", icon: "link" } as const;
    case "frame":
      return { to: "/seiten/$id", params: { id: seite.id }, icon: "embed" } as const;
  }
}

/** Dieselben Seiten wie in der Navigation, gefiltert nach Rolle, Rechtsform, Mitarbeitern, Bereichen und eigenen Seiten (#617) */
export function sichtbareNavSeiten({
  inhaber,
  gesellschaft,
  bilanz,
  gbr,
  eg,
  hatMitarbeiter,
  ausgeblendet,
  eigeneSeiten,
  oidcOnly = false,
  modus,
}: NavKontext & { inhaber: boolean; eigeneSeiten: readonly EigeneSeiteNav[]; oidcOnly?: boolean; modus: ModeId | null }): SichtbareSeite[] {
  const gruppen = inhaber ? NAV_GROUPS : STEUERBERATUNG_NAV;
  const seiten: SichtbareSeite[] = [
    {
      key: "uebersicht",
      label: "Übersicht",
      group: "Navigation",
      icon: "overview",
      to: inhaber ? "/" : STEUERBERATUNG_START,
    },
  ];
  for (const group of gruppen) {
    for (const link of group.links) {
      // Ausgeblendetes gilt nur für die Navigation der Firma, die Steuerberatung hat ihre eigene
      if (!navLinkSichtbar(link, { gesellschaft, bilanz, gbr, eg, hatMitarbeiter, ausgeblendet: inhaber ? ausgeblendet : [] })) continue;
      seiten.push({ key: link.to, label: link.label, group: group.label, icon: link.icon, to: link.to, hinweis: group.hinweis });
    }
  }
  // Nach den Menüpunkten: Ohne Eingabe zeigt die Suche nur die ersten
  for (const { unter, keywordsEinzelunternehmen, keywords, ...unterseite } of UNTERSEITEN) {
    const menuepunkt = seiten.find((s) => s.to === unter);
    const fachwoerter = keywordsEinzelunternehmen && !gesellschaft && !gbr ? `${keywords} ${keywordsEinzelunternehmen}` : keywords;
    if (menuepunkt && (inhaber || steuerberatungSieht(unterseite.to)))
      seiten.push({ ...unterseite, keywords: fachwoerter, key: unterseite.to, group: menuepunkt.label, icon: menuepunkt.icon });
  }
  for (const seite of eigeneSeiten) {
    if (inhaber || vomBetreiber(seite)) seiten.push({ key: `seite-${seite.id}`, label: seite.name, group: "Eigene Seiten", ...eigeneSeiteZiel(seite, modus) });
  }
  if (inhaber) {
    seiten.push({
      key: "einstellungen",
      label: "Einstellungen",
      group: "Konto",
      icon: "settings",
      to: "/einstellungen",
    });
    for (const area of settingsAreas(oidcOnly)) {
      seiten.push({
        key: `einstellungen-${area.id}`,
        label: area.label,
        group: "Einstellungen",
        icon: "settings",
        to: "/einstellungen",
        settingsArea: area.id,
        keywords: area.keywords ? `${area.hint} ${area.keywords}` : area.hint,
      });
    }
  }
  return seiten;
}
