import { type Rolle, siehtSeite, steuerberatungSieht, STEUERBERATUNG_START, VERTRIEB_START } from "../../lib/rollen.ts";
import { type Bereich, BEREICH_LISTE, BEREICHE, type Rechte, reicht, wirksameRechte } from "./bereiche.ts";
import { type Freigabe, freigeben } from "./freigabe.ts";

/** Wer irgendwo bearbeitet, kann Aufgaben bekommen und abhaken; was er davon sieht, entscheidet das Modul */
const EIN_RECHT = BEREICH_LISTE.filter((bereich) => BEREICHE[bereich].stufen.some((stufe) => stufe === "bearbeiten"))
  .map((bereich) => `${bereich}:bearbeiten`)
  .join(" ");

/*
 * Bereich je Seite, für Navigation, Links und Umleitung (Angaben wie in freigabe.ts). Der Server prüft jede Anfrage
 * unabhängig davon. Eine neue Seite trägt ihre Zeile hier ein; seiten.test.ts meldet, wenn sie fehlt.
 */
export const SEITEN: Readonly<Record<string, string>> = {
  "/": "inhaber",
  "/abschluss": "buchhaltung",
  "/abschluss/$jahr": "buchhaltung",
  "/angebote": "verkauf",
  "/angebote/neu": "verkauf:bearbeiten",
  "/angebote/$id": "verkauf",
  "/anlagen": "anlagen",
  "/anlagen/neu": "anlagen:bearbeiten",
  "/anlagen/$id": "anlagen",
  "/anlagen/fahrzeuge/neu": "anlagen:bearbeiten",
  "/anlagen/fahrzeuge/$id": "anlagen",
  "/arbeitsweg": "anlagen",
  "/archiv": "buchhaltung",
  "/archiv/auftrag/$id": "buchhaltung",
  "/archiv/beleg/$id": "buchhaltung",
  "/artikel": "kontakte",
  "/auftragsbestaetigungen": "verkauf",
  "/auftragsbestaetigungen/neu": "verkauf:bearbeiten",
  "/auftragsbestaetigungen/$id": "verkauf",
  "/aufgaben": EIN_RECHT,
  "/ausschuettungen": "inhaber",
  "/austausch": "austausch",
  "/auswertungen": "buchhaltung",
  "/auswertungen/bwa": "buchhaltung",
  "/auswertungen/bwa/ansichten": "buchhaltung",
  "/auswertungen/gewinn": "buchhaltung",
  "/auswertungen/kunden": "buchhaltung",
  "/auswertungen/liquiditaet": "buchhaltung",
  "/auswertungen/liquiditaet/rueckblick": "buchhaltung",
  "/auswertungen/offene-posten": "buchhaltung",
  "/auswertungen/planung": "buchhaltung",
  "/auswertungen/vertraege": "buchhaltung",
  "/auswertungen/vorpruefung": "buchhaltung",
  "/bank": "bank",
  "/bank/auszuege": "bank",
  "/bank/qonto": "inhaber",
  "/bank/regeln": "bank",
  "/bank/toepfe": "bank",
  "/bank/verbinden/$anbieter": "inhaber",
  "/bank/verbindungen": "inhaber",
  "/bank/wechsel": "inhaber",
  "/belege": "belege",
  "/belege/$id": "belege",
  "/belege/$id/seiten": "belege:bearbeiten",
  "/belege/ohne-datei": "belege:bearbeiten",
  "/benachrichtigungen": "konto",
  "/buchungen": "buchhaltung",
  "/buchungen/neu": "buchhaltung:bearbeiten",
  "/csv-import": "inhaber",
  "/darlehen": "anlagen",
  "/darlehen/$id": "anlagen",
  "/dauerbelege": "belege",
  "/dauerbelege/neu": "buchen+belege",
  "/dauerbelege/$id": "belege",
  "/einrichtung": "inhaber",
  "/einstellungen": "einstellungen zugaenge exporte lohn",
  "/einstellungen/amazon-business": "inhaber",
  "/einstellungen/belegordner": "inhaber",
  "/einstellungen/datev": "inhaber",
  "/einstellungen/gewinnermittlung": "inhaber",
  "/einstellungen/kundenportal": "einstellungen",
  "/einstellungen/online-zahlung": "inhaber",
  "/einstellungen/protokoll": "inhaber",
  "/einstellungen/umzug": "inhaber",
  "/einstellungen/verfahrensdokumentation": "inhaber",
  "/einstellungen/webshops": "inhaber",
  "/exporte": "exporte",
  "/exporte/datev": "exporte",
  "/fahrtenbuch": "anlagen",
  "/finanzamt": "steuern",
  "/fristen": "steuern",
  "/gesellschafter": "inhaber",
  "/gesellschafter/kapital": "inhaber",
  "/gesellschafter/verteilung": "inhaber",
  "/gesellschafter/steuern": "inhaber",
  "/handy": "konto",
  "/jahreserklaerung": "steuern",
  "/jahreserklaerung/$jahr": "steuern",
  "/kasse": "kasse",
  "/kasse/tageseinnahme": "kasse:bearbeiten",
  "/kasse/einlesen": "kasse:bearbeiten",
  "/kasse/zaehlen": "kasse:bearbeiten",
  "/kontakte": "kontakte",
  "/kontakte/neu": "kontakte:bearbeiten",
  "/kontakte/telefonbuch": "kontakte:bearbeiten",
  "/kontakte/zusammenfuehren": "kontakte:bearbeiten",
  "/kontakte/$id": "kontakte",
  "/kontakte/$id/konto": "kontakte",
  "/kontakte/$id/offene-rechnungen": "verkauf",
  "/konten": "buchhaltung",
  "/konten/kontakte": "buchhaltung",
  "/konten/$konto": "buchhaltung",
  "/kontenplan": "buchhaltung",
  "/kontenplan/wechsel": "inhaber",
  "/ladenkasse": "ladenkasse",
  "/ladenkasse/abschluss": "ladenkasse:bearbeiten",
  "/ladenkasse/beleg/$id": "ladenkasse",
  "/ladenkasse/einrichten": "inhaber",
  "/ladenkasse/finanzamt": "steuern",
  "/lastschriften": "zahlungen",
  "/leistungen": "verkauf",
  "/lieferscheine": "verkauf",
  "/lieferscheine/$id": "verkauf",
  "/lohn": "lohn",
  "/lohn/abwesenheiten": "lohn",
  "/lohn/abwesenheiten/$id": "lohn",
  "/lohn/anmeldung": "lohn",
  "/lohn/anmeldung/$zeitraum": "lohn",
  "/lohn/arbeitsbescheinigung/$id": "lohn",
  "/lohn/bescheinigung/$jahr": "lohn",
  "/lohn/buchungen": "lohn",
  "/lohn/buchungen/neu": "lohn:bearbeiten",
  "/lohn/buchungen/$id": "lohn",
  "/lohn/einrichten": "lohn",
  "/lohn/elstam": "lohn",
  "/lohn/erstattungen": "lohn",
  "/lohn/unfallversicherung": "lohn",
  "/lohn/pruefung": "lohn",
  "/lohn/ende": "lohn",
  "/lohn/ausland": "lohn",
  "/lohn/kurzarbeit": "lohn",
  "/lohn/journal": "lohn",
  "/lohn/erstattungen/$id": "lohn",
  "/lohn/jahresausgleich/$jahr": "lohn",
  "/lohn/korrektur/$id": "lohn:bearbeiten",
  "/lohn/korrekturen": "lohn",
  "/lohn/krankenkassen": "lohn",
  "/lohn/krankmeldung/$id": "lohn",
  "/lohn/krankenkassen/$id": "lohn",
  "/lohn/lohnarten": "lohn",
  "/lohn/mitarbeiter/neu": "lohn:bearbeiten",
  "/lohn/mitarbeiter/$id": "lohn",
  "/lohn/personalakte": "lohn",
  "/lohn/umstieg": "lohn",
  "/meine-unterlagen": "konto",
  "/pauschalen": "buchhaltung",
  "/rechnungen": "verkauf",
  "/rechnungen/neu": "verkauf:bearbeiten",
  "/rechnungen/$id": "verkauf",
  "/rechnungen/$id/raten": "festschreiben",
  "/rechnungen/einnahme": "festschreiben",
  "/rechnungen/korrektur": "festschreiben",
  "/rechnungen/freigeben": "festschreiben",
  "/rechnungen/gutschrift": "festschreiben",
  "/rechnungen/mahnwesen": "festschreiben",
  "/rechnungen/mahnwesen/$id": "festschreiben",
  "/rechnungen/mahnwesen/freigeben": "festschreiben",
  "/rechnungen/wiederkehrend": "verkauf",
  "/rechnungen/wiederkehrend/neu": "festschreiben+verkauf",
  "/rechnungen/wiederkehrend/$id": "verkauf",
  "/reisekosten": "buchhaltung lohn",
  "/reisekosten/neu": "buchhaltung:bearbeiten lohn:bearbeiten",
  "/reisekosten/$id": "buchhaltung lohn",
  "/seiten/$id": "inhaber",
  "/sonstige-posten": "buchhaltung",
  "/sonstige-posten/$id": "buchhaltung",
  "/steuerberatung": "inhaber",
  "/sv-meldeportal": "lohn",
  "/teilen": "belege:bearbeiten kontakte:bearbeiten",
  "/textbausteine": "kontakte",
  "/ueberweisungen": "zahlungen",
  "/ueberweisungen/bank": "zahlungen",
  "/ueberweisungen/einstellungen": "inhaber",
  "/ueberweisungen/erzeugt": "zahlungen",
  "/ueberweisungen/vorlagen": "zahlungen",
  "/umsatzsteuer": "steuern",
  "/umsatzsteuer/$zeitraum": "steuern",
  "/umsatzsteuer/aenderungen": "steuern",
  "/umsatzsteuer/oss": "steuern",
  "/umsatzsteuer/oss/$quartal": "steuern",
  "/umsatzsteuer/zm/$quartal": "steuern",
  "/zugang": "konto",
};

/** Seiten, die ein Bereich öffnet und ein anderer bearbeitet: Ohne den zweiten sagt ein Hinweis, dass man nur liest */
export const BEARBEITEN: Readonly<Record<string, Bereich>> = {
  "/dauerbelege/$id": "buchen",
  "/rechnungen/wiederkehrend/$id": "festschreiben",
};

export interface SeitenKonto {
  role: Rolle;
  rechte?: Rechte;
  /** Mit einem Mitarbeiter verbunden: sieht die eigenen Abrechnungen */
  unterlagen?: boolean;
}

const teile = (pfad: string) => pfad.split("/").filter(Boolean);
const MUSTER = Object.keys(SEITEN).map((seite) => ({ seite, teile: teile(seite), feste: teile(seite).filter((teil) => !teil.startsWith("$")).length }));

/** Seite zu einem Pfad; der Treffer mit den meisten festen Teilen gewinnt */
function seiteZu(pathname: string): string | undefined {
  const pfad = teile(pathname);
  const [treffer] = MUSTER.filter((m) => m.teile.length === pfad.length && m.teile.every((teil, i) => teil.startsWith("$") || teil === pfad[i])).sort(
    (a, b) => b.feste - a.feste,
  );
  return treffer?.seite;
}

export function bereichDerSeite(pathname: string): string | undefined {
  const seite = seiteZu(pathname);
  return seite && SEITEN[seite];
}

/** Intern, auch für eine Steuerberatung mit Rechten; mit ihr spricht die Firma im Austausch */
const EIGENE_UNTERLAGEN = "/meine-unterlagen";
const INTERN: readonly string[] = ["/aufgaben", "/benachrichtigungen", EIGENE_UNTERLAGEN];

/** Links des Betreibers sieht jeder Zugang */
const BETREIBER_SEITE = /^\/seiten\/betreiber-[1-9]\d*$/;

/**
 * Ob und in welcher Ansicht ein Zugang die Seite öffnet; null leitet auf seine Startseite um. Wer dort bearbeiten darf,
 * sieht sie wie der Inhaber. Seiten mit eigener Leseansicht zeigen Lesenden die der Steuerberatung.
 */
export function seitenAnsicht(konto: SeitenKonto, pathname: string): Freigabe | null {
  if (konto.unterlagen && seiteZu(pathname) === EIGENE_UNTERLAGEN) return { ansicht: konto.role, nurLesen: false };
  if (konto.role === "vertrieb") return siehtSeite(konto.role, pathname) ? { ansicht: konto.role, nurLesen: false } : null;
  if (konto.role === "mitarbeiter" && BETREIBER_SEITE.test(pathname)) return { ansicht: konto.role, nurLesen: false };
  if (konto.role === "steuerberatung" && INTERN.includes(seiteZu(pathname) ?? "")) return null;
  const frei = freigeben(konto, steuerberatungSieht(pathname) ? "lesen" : "inhaber", bereichDerSeite(pathname), "lesen");
  const bearbeitet = BEARBEITEN[seiteZu(pathname) ?? ""];
  if (!frei || !bearbeitet || konto.role === "inhaber" || reicht(wirksameRechte(konto.role, konto.rechte ?? {}), bearbeitet, "bearbeiten")) return frei;
  return { ...frei, nurLesen: true };
}

const REIHENFOLGE = [
  "/belege",
  "/rechnungen",
  "/bank",
  "/kasse",
  "/ladenkasse",
  "/lohn",
  "/auswertungen",
  "/umsatzsteuer",
  "/austausch",
  "/kontakte",
  "/anlagen",
  "/ueberweisungen",
  "/einstellungen",
] as const;

/** Startseite eines Zugangs: bei Mitarbeitern die erste Seite, die sie öffnen dürfen */
export function startseiteFuer(
  konto: SeitenKonto,
): "/" | "/zugang" | typeof EIGENE_UNTERLAGEN | typeof STEUERBERATUNG_START | typeof VERTRIEB_START | (typeof REIHENFOLGE)[number] {
  if (konto.role === "inhaber") return "/";
  if (konto.role === "steuerberatung") return STEUERBERATUNG_START;
  if (konto.role === "vertrieb") return VERTRIEB_START;
  return REIHENFOLGE.find((seite) => seitenAnsicht(konto, seite)) ?? (konto.unterlagen ? EIGENE_UNTERLAGEN : "/zugang");
}
