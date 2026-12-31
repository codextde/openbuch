import { ASSET_ACCOUNTS } from "../afa.ts";
import { istBankSachkonto } from "../bank-sachkonto.ts";
import { DARLEHEN_KONTEN } from "../darlehen.ts";
import { ownAccountParentInfo } from "../elternkonto.ts";
import { fruehereKonten } from "../kontenaenderungen.ts";
import { KAPG_STEUER_KONTEN } from "../koerperschaft.ts";
import { KATEGORIE_HILFE } from "../kategorien/index.ts";
import { type Kontoart, kontenklasse, kontoart } from "../ledger.ts";
import { LOHN_KONTEN, LOHN_SACHBEZUG_KONTEN } from "../lohn-buchung.ts";
import { SACHENTNAHME_KONTEN } from "../manual.ts";
import { PAUSCHALE_KONTEN } from "../pauschalen.ts";
import { LOHNBUERO_ARTEN, LOHNBUERO_GRUPPEN, type LohnbueroArtInfo } from "../lohnbuero/index.ts";
import { ACCOUNTS, EXPENSE_CATEGORIES, type ExpenseCategory, hatEigenschaft, type Kontenrahmen } from "../posting.ts";
import { PRIVATE_USE_ACCOUNTS } from "../private-use.ts";
import { STEUER_KONTEN } from "../steuerzahlung.ts";
import { OPENBUCH_KONTONUMMERN, type OpenbuchKontoSchluessel } from "./konten.ts";
import { SKONTO_KLEINUNTERNEHMER } from "./minderung-kleinunternehmer.ts";
import { VORTRAG_ACCOUNTS } from "../vortrag.ts";

/*
 * Was ein Konto im Kontenplan über sich sagt (/kontenplan): wofür es da ist, die Umsatzsteuer darauf und seine Kategorie. Die Konten
 * selbst stehen verstreut in den Tabellen, nach denen gebucht wird; hier kommt nur der Text dazu.
 */

export interface KontoAngaben {
  art: Kontoart;
  klasse: string;
  /** Kategorie am Beleg, die auf dieses Konto bucht */
  kategorie: string | null;
  wofuer: string;
  /** Umsatzsteuer oder Vorsteuer auf dem Konto; null, wo sie keine Rolle spielt */
  steuer: string | null;
}

interface Text {
  wofuer: string;
  steuer?: string;
}

/** Wie im Fenster „Alle Kategorien“, ohne den Punkt am Satzende */
const kategorieText = (kategorie: ExpenseCategory) => KATEGORIE_HILFE[kategorie].was.replace(/\.$/, "");

/** Texte zu den Rollen in ACCOUNTS; der Schlüssel ist der Weg zur Kontonummer */
const ROLLEN: Record<string, Text> = {
  forderungen: { wofuer: "Was Kunden dir aus Rechnungen schulden; Sammelkonto aller Debitoren" },
  verbindlichkeiten: { wofuer: "Was du Lieferanten aus Belegen schuldest; Sammelkonto aller Kreditoren" },
  bank: { wofuer: "Geld auf dem Bankkonto" },
  kasse: { wofuer: "Bargeld in der Kasse" },
  kreditkartenabrechnung: { wofuer: "Ausgaben mit der Kreditkarte, bis die Abrechnung vom Bankkonto abgeht" },
  "erloese.1900": { wofuer: "Rechnungen und Einnahmen zum Regelsteuersatz", steuer: "19 %" },
  "erloese.700": { wofuer: "Rechnungen und Einnahmen zum ermäßigten Steuersatz", steuer: "7 %" },
  "erloese.0": { wofuer: "Einnahmen ohne Umsatzsteuer, die auf kein genaueres Konto gehören", steuer: "ohne" },
  erloeseNullsatz: { wofuer: "Lieferung und Montage von Photovoltaik zum Nullsteuersatz (§ 12 Abs. 3 UStG)", steuer: "0 %" },
  "erloeseSonder.reverse_charge": { wofuer: "Leistungen an Unternehmen im EU-Ausland, der Kunde schuldet die Steuer", steuer: "schuldet der Kunde" },
  "erloeseSonder.bauleistung_13b": { wofuer: "Leistungen im Inland, für die der Kunde die Steuer schuldet (§ 13b UStG)", steuer: "schuldet der Kunde" },
  "erloeseSonder.drittland": { wofuer: "Leistungen an Kunden außerhalb der EU, dort steuerbar", steuer: "nicht steuerbar" },
  "erloeseSonder.eu_sonstige": { wofuer: "Leistungen, die in einem anderen EU-Land steuerbar sind", steuer: "nicht steuerbar" },
  "erloeseSonder.oss_ware": { wofuer: "Ware an Privatkunden im EU-Ausland über den One-Stop-Shop", steuer: "Satz des Ziellands" },
  "erloeseSonder.oss_digital": { wofuer: "Digitale Leistungen an Privatkunden im EU-Ausland über den One-Stop-Shop", steuer: "Satz des Ziellands" },
  "erloeseSonder.ig_lieferung": { wofuer: "Warenlieferungen an Unternehmen im EU-Ausland", steuer: "steuerfrei" },
  "erloeseSonder.ausfuhr": { wofuer: "Warenlieferungen in Länder außerhalb der EU", steuer: "steuerfrei" },
  "erloeseSonder.steuerfrei_vorsteuer": { wofuer: "Steuerfreie Umsätze, bei denen die Vorsteuer abziehbar bleibt", steuer: "steuerfrei" },
  "erloeseSonder.steuerfrei": { wofuer: "Steuerfreie Umsätze ohne Vorsteuerabzug, etwa Unterricht oder Heilbehandlung", steuer: "steuerfrei" },
  "erloeseSonder.kleinunternehmer": { wofuer: "Alle Umsätze eines Kleinunternehmers", steuer: "steuerfrei (§ 19 UStG)" },
  "ust.1900": { wofuer: "Umsatzsteuer, die du dem Finanzamt schuldest", steuer: "19 %" },
  "ust.700": { wofuer: "Umsatzsteuer, die du dem Finanzamt schuldest", steuer: "7 %" },
  "ustNichtFaellig.1900": { wofuer: "Umsatzsteuer offener Rechnungen bei Ist-Versteuerung; fällig wird sie mit der Zahlung", steuer: "19 %" },
  "andererSatz.erloese": { wofuer: "Umsätze zu 16 % und 5 % aus dem 2. Halbjahr 2020", steuer: "16 % und 5 %" },
  "andererSatz.ust": { wofuer: "Umsatzsteuer aus Umsätzen zu 16 % und 5 % aus dem 2. Halbjahr 2020", steuer: "16 % und 5 %" },
  "andererSatz.ustNichtFaellig": {
    wofuer: "Umsatzsteuer offener Rechnungen zu 16 % und 5 % bei Ist-Versteuerung; fällig wird sie mit der Zahlung",
    steuer: "16 % und 5 %",
  },
  "ustNichtFaellig.700": { wofuer: "Umsatzsteuer offener Rechnungen bei Ist-Versteuerung; fällig wird sie mit der Zahlung", steuer: "7 %" },
  "ustOss.oss_ware": { wofuer: "Umsatzsteuer anderer EU-Länder auf Ware, gemeldet über den One-Stop-Shop", steuer: "Satz des Ziellands" },
  "ustOss.oss_digital": { wofuer: "Umsatzsteuer anderer EU-Länder auf digitale Leistungen, gemeldet über den One-Stop-Shop", steuer: "Satz des Ziellands" },
  "ustOss.oss_dienst": { wofuer: "Umsatzsteuer anderer EU-Länder auf sonstige Leistungen, gemeldet über den One-Stop-Shop", steuer: "Satz des Ziellands" },
  ossZahlung: { wofuer: "Zahlungen zur Quartalsmeldung im One-Stop-Shop" },
  "vorsteuer.1900": { wofuer: "Umsatzsteuer aus Belegen, die du vom Finanzamt zurückbekommst", steuer: "19 %" },
  "vorsteuer.700": { wofuer: "Umsatzsteuer aus Belegen, die du vom Finanzamt zurückbekommst", steuer: "7 %" },
  "vorsteuer.1600": { wofuer: "Vorsteuer aus Belegen vom zweiten Halbjahr 2020", steuer: "16 %" },
  "vorsteuer.500": { wofuer: "Vorsteuer aus Belegen vom zweiten Halbjahr 2020", steuer: "5 %" },
  "vorsteuer.custom": { wofuer: "Vorsteuer zu einem anderen Satz, etwa von Landwirten", steuer: "eigener Satz" },
  vorsteuerNochNichtAbziehbar: { wofuer: "Vorsteuer, die erst in einem späteren Monat zählt" },
  ustRc: { wofuer: "Umsatzsteuer, die du für die Leistung eines anderen schuldest (§ 13b UStG)", steuer: "§ 13b" },
  vorsteuerRc: { wofuer: "Vorsteuer zur selbst geschuldeten Umsatzsteuer nach § 13b UStG", steuer: "§ 13b" },
  ustRcNochNichtEntstanden: { wofuer: "Steuer nach § 13b UStG, die erst in einem späteren Monat entsteht", steuer: "§ 13b" },
  "ustIge.1900": { wofuer: "Umsatzsteuer auf Ware aus dem EU-Ausland, die du selbst schuldest", steuer: "19 %" },
  "ustIge.700": { wofuer: "Umsatzsteuer auf Ware aus dem EU-Ausland, die du selbst schuldest", steuer: "7 %" },
  "vorsteuerIge.1900": { wofuer: "Vorsteuer aus dem Kauf von Ware im EU-Ausland", steuer: "19 %" },
  "vorsteuerIge.700": { wofuer: "Vorsteuer aus dem Kauf von Ware im EU-Ausland", steuer: "7 %" },
  erhalteneAnzahlungen: { wofuer: "Geld für Leistungen, die du noch nicht erbracht hast" },
  erhalteneKautionen: { wofuer: "Kautionen von Kunden, die du zurückzahlen musst" },
  verrechnung: { wofuer: "Zwischenkonto, wenn sich zwei Belege ohne Zahlung ausgleichen" },
  privateinlagen: { wofuer: "Eigenes Geld, das du in den Betrieb gibst, und privat bezahlte Belege" },
  privatentnahmen: { wofuer: "Geld, das du aus dem Betrieb für dich nimmst" },
  spenden: { wofuer: "Spenden vom Geschäftskonto; sie zählen in der Einkommensteuer, nicht im Gewinn" },
  gesellschafter: { wofuer: "Verrechnung zwischen Gesellschaft und Gesellschaftern" },
  kapestEinbehalt: { wofuer: "Einbehaltene Kapitalertragsteuer auf Ausschüttungen" },
  geldtransit: { wofuer: "Geld auf dem Weg zwischen zwei eigenen Konten; am Ende steht hier nichts" },
  ustVorauszahlung: { wofuer: "Zahlungen aus den Umsatzsteuer-Voranmeldungen des Jahres" },
  sondervorauszahlung: { wofuer: "Sondervorauszahlung für die Dauerfristverlängerung" },
  nebenkostenGeldverkehr: { wofuer: kategorieText("geldverkehr") },
  saldenvortrag: { wofuer: "Gegenkonto für Anfangsbestände" },
  mahnerloes: { wofuer: "Zinsen auf Guthaben, bezahlte Mahngebühren und Verzugszinsen", steuer: "nicht steuerbar" },
  zinsertraege: { wofuer: "Zinsen auf Guthaben, bezahlte Mahngebühren und Verzugszinsen", steuer: "nicht steuerbar" },
  mahngebuehrGezahlt: { wofuer: "Mahngebühren an Lieferanten und Betriebsausgaben ohne eigene Kategorie" },
  verzugszinsGezahlt: { wofuer: "Zinsen für kurzfristige Schulden, auch Verzugszinsen an Lieferanten" },
  schadenersatz: { wofuer: "Zahlungen von Versicherungen und Schadenersatz", steuer: "nicht steuerbar" },
  sonstigeErtraege: { wofuer: "Einnahmen, die keine Umsätze sind, etwa Zuschüsse oder Cashback" },
  kartenCashback: { wofuer: "Einnahmen, die keine Umsätze sind, etwa Zuschüsse oder Cashback" },
  skontiGewaehrt: { wofuer: "Skonto, das Kunden abziehen", steuer: "wie die Rechnung" },
  skontiErhalten: { wofuer: "Skonto, das du bei Lieferanten abziehst", steuer: "wie der Beleg" },
  forderungsverluste: { wofuer: "Rechnungen, die der Kunde endgültig nicht bezahlt" },
  kursAufwand: { wofuer: "Verlust, wenn sich der Kurs bis zur Zahlung verschlechtert" },
  kursErtrag: { wofuer: "Gewinn, wenn sich der Kurs bis zur Zahlung verbessert" },
};

const ANLAGEN: Record<string, Text> = {
  "anlage.kfz": { wofuer: "Autos im Betriebsvermögen, zum Buchwert" },
  "anlage.transport": { wofuer: "Fahrräder, Anhänger und andere Transportmittel, zum Buchwert" },
  "anlage.edv": { wofuer: "Computer, Möbel und Büroeinrichtung, zum Buchwert" },
  "anlage.sonstiges": { wofuer: "Werkzeuge, Maschinen und übrige Ausstattung, zum Buchwert" },
  gwg: { wofuer: kategorieText("hardware") },
  sammelposten: { wofuer: "Gegenstände von 250 bis 1.000 € netto, zusammen über fünf Jahre abgeschrieben" },
  afa: { wofuer: "Jährliche Abschreibung aus dem Anlagenverzeichnis" },
  afaKfz: { wofuer: "Jährliche Abschreibung der Fahrzeuge" },
  sonderAfa: { wofuer: "Zusätzliche Abschreibung für kleine und mittlere Betriebe (§ 7g Abs. 5 EStG)" },
  sonderAfaKfz: { wofuer: "Zusätzliche Abschreibung für Fahrzeuge (§ 7g Abs. 5 EStG)" },
  iabHerabsetzung: { wofuer: "Abzug beim Kauf nach einem Investitionsabzugsbetrag (§ 7g Abs. 2 EStG)" },
  iabHerabsetzungKfz: { wofuer: "Abzug beim Kauf eines Fahrzeugs nach einem Investitionsabzugsbetrag (§ 7g Abs. 2 EStG)" },
  afaGwg: { wofuer: "Abzug geringwertiger Gegenstände im Jahr des Kaufs" },
  afaSammelposten: { wofuer: "Ein Fünftel des Sammelpostens je Jahr" },
  restbuchwert: { wofuer: "Restwert verkaufter oder ausgesonderter Anlagen, wenn ein Verlust bleibt" },
  restbuchwertGewinn: { wofuer: "Restwert verkaufter Anlagen, wenn ein Gewinn bleibt" },
  "verkauf.ust19": { wofuer: "Verkauf oder Entnahme von Anlagen mit Gewinn", steuer: "19 %" },
  "verkauf.ausfuhr": { wofuer: "Verkauf von Anlagen mit Gewinn in Länder außerhalb der EU", steuer: "steuerfrei" },
  "verkauf.igLieferung": { wofuer: "Verkauf von Anlagen mit Gewinn an Unternehmen im EU-Ausland", steuer: "steuerfrei" },
  "verkauf.sonstige": { wofuer: "Verkauf oder Entnahme von Anlagen mit Gewinn, ohne Umsatzsteuer", steuer: "ohne" },
  "verkaufVerlust.ust19": { wofuer: "Verkauf oder Entnahme von Anlagen mit Verlust", steuer: "19 %" },
  "verkaufVerlust.ausfuhr": { wofuer: "Verkauf von Anlagen mit Verlust in Länder außerhalb der EU", steuer: "steuerfrei" },
  "verkaufVerlust.igLieferung": { wofuer: "Verkauf von Anlagen mit Verlust an Unternehmen im EU-Ausland", steuer: "steuerfrei" },
  "verkaufVerlust.sonstige": { wofuer: "Verkauf oder Entnahme von Anlagen mit Verlust, ohne Umsatzsteuer", steuer: "ohne" },
};

const LOHN: Record<string, Text> = {
  gehaelter: { wofuer: "Bruttogehälter der Angestellten" },
  ggf: { wofuer: "Gehalt der Geschäftsführer, die an der Gesellschaft beteiligt sind" },
  minijob: { wofuer: "Löhne für Minijobs" },
  minijobPauschsteuer: { wofuer: "Pauschale Lohnsteuer für Minijobs" },
  sozial: { wofuer: "Anteil des Arbeitgebers an der Sozialversicherung" },
  minijobSozial: { wofuer: "Pauschale Beiträge für Minijobs" },
  aushilfen: { wofuer: "Löhne für kurzfristig Beschäftigte" },
  aushilfenPauschsteuer: { wofuer: "Pauschale Lohnsteuer für kurzfristig Beschäftigte" },
  kurzarbeit: { wofuer: "Ausgezahltes Kurzarbeitergeld, das die Agentur für Arbeit noch erstattet" },
  verbLohn: { wofuer: "Nettolöhne, die noch auszuzahlen sind" },
  verbLohnsteuer: { wofuer: "Lohnsteuer, die noch ans Finanzamt geht" },
  verbSv: { wofuer: "Beiträge, die noch an die Krankenkassen gehen" },
};

const DARLEHEN: Record<string, Text> = {
  "bank.ohne": { wofuer: "Restschuld von Bankdarlehen" },
  "bank.bis1": { wofuer: "Restschuld von Bankdarlehen, fällig binnen eines Jahres" },
  "bank.bis5": { wofuer: "Restschuld von Bankdarlehen, fällig in ein bis fünf Jahren" },
  "bank.ueber5": { wofuer: "Restschuld von Bankdarlehen, fällig in mehr als fünf Jahren" },
  "sonstige.ohne": { wofuer: "Restschuld von Darlehen anderer Geldgeber" },
  "sonstige.bis1": { wofuer: "Restschuld von Darlehen anderer Geldgeber, fällig binnen eines Jahres" },
  "sonstige.bis5": { wofuer: "Restschuld von Darlehen anderer Geldgeber, fällig in ein bis fünf Jahren" },
  "sonstige.ueber5": { wofuer: "Restschuld von Darlehen anderer Geldgeber, fällig in mehr als fünf Jahren" },
  zinsenKurzfristig: { wofuer: "Zinsen für kurzfristige Schulden, auch Verzugszinsen an Lieferanten" },
  zinsenLangfristig: { wofuer: "Zinsen für Darlehen mit mehr als einem Jahr Laufzeit" },
  zinsenAnlagevermoegen: { wofuer: "Zinsen für Darlehen, mit denen du Anlagen gekauft hast" },
  gebuehren: { wofuer: "Provisionen und Gebühren für Darlehen" },
};

const STEUERN: Record<string, Text> = {
  ustVorjahr: { wofuer: "Umsatzsteuer des Vorjahres, die noch zu zahlen oder zu erstatten ist" },
  ustFruehereJahre: { wofuer: "Umsatzsteuer aus Jahren vor dem Vorjahr" },
  gewst: { wofuer: "Gewerbesteuer des laufenden Jahres; sie mindert den Gewinn nicht" },
  gewstVorjahre: { wofuer: "Gewerbesteuer früherer Jahre, Nachzahlung oder Erstattung" },
  kst: { wofuer: "Körperschaftsteuer des laufenden Jahres" },
  kstVorjahre: { wofuer: "Körperschaftsteuer früherer Jahre, Nachzahlung" },
  kstErstattungVorjahre: { wofuer: "Körperschaftsteuer früherer Jahre, Erstattung" },
  soli: { wofuer: "Solidaritätszuschlag des laufenden Jahres" },
  soliVorjahre: { wofuer: "Solidaritätszuschlag früherer Jahre, Nachzahlung" },
  soliErstattungVorjahre: { wofuer: "Solidaritätszuschlag früherer Jahre, Erstattung" },
  kapest: { wofuer: "Kapitalertragsteuer, die die Bank von Zinsen einbehält" },
  kapestSoli: { wofuer: "Solidaritätszuschlag auf einbehaltene Kapitalertragsteuer" },
  rueckstellungKst: { wofuer: "Körperschaftsteuer, die für ein abgelaufenes Jahr noch kommt" },
  rueckstellungGewst: { wofuer: "Gewerbesteuer, die für ein abgelaufenes Jahr noch kommt" },
  privatsteuern: { wofuer: "Einkommensteuer und andere private Steuern vom Geschäftskonto" },
};

const OPENBUCH: Record<OpenbuchKontoSchluessel, Text> = {
  reiseFahrtkosten: { wofuer: "Kilometergeld, Bahn, Taxi und Flug aus Reisen der Beschäftigten", steuer: "wie der Beleg" },
  reiseVerpflegung: { wofuer: "Verpflegungspauschalen aus Reisen der Beschäftigten", steuer: "ohne" },
  reiseUebernachtung: { wofuer: "Hotel und Übernachtungspauschalen aus Reisen der Beschäftigten", steuer: "wie der Beleg" },
  reiseVerbindlichkeit: { wofuer: "Reisekosten, die Beschäftigten noch zustehen, bis zur Überweisung oder zum Lohn" },
  kautionGezahlt: { wofuer: "Kautionen, die du hinterlegt hast und zurückbekommst" },
  fremdgeld: { wofuer: "Geld, das du für andere einnimmst und weiterleitest" },
  rueckforderung: { wofuer: "Doppelt oder zu viel Gezahltes, das du von einem Lieferanten zurückbekommst" },
  darlehenGegeben: { wofuer: "Geld, das du verliehen hast und zurückbekommst" },
  forderungGesellschafter: { wofuer: "Darlehen der Gesellschaft an ihre Gesellschafter" },
  gesellschafterdarlehenBis1: { wofuer: "Darlehen der Gesellschafter an die Gesellschaft, fällig binnen eines Jahres" },
  gesellschafterdarlehenBis5: { wofuer: "Darlehen der Gesellschafter an die Gesellschaft, fällig in ein bis fünf Jahren" },
  gesellschafterdarlehenUeber5: { wofuer: "Darlehen der Gesellschafter an die Gesellschaft, fällig in mehr als fünf Jahren" },
  zinsenGesellschafterdarlehen: { wofuer: "Zinsen für Darlehen der Gesellschafter" },
  stilleEinlage: { wofuer: "Einlage eines stillen Gesellschafters und Gewinnanteile, die er noch bekommt" },
  gewinnanteilStille: { wofuer: "Anteil des stillen Gesellschafters am Gewinn" },
  wegeAbziehbar: { wofuer: "Wege zur Betriebsstätte: Entfernungspauschale, der abziehbare Teil" },
  eigeneVerpflegung: { wofuer: "Eigenes Frühstück und Essen auf Reisen; dafür zählt die Verpflegungspauschale", steuer: "wie der Beleg" },
  wegeNichtAbziehbar: { wofuer: "Wege zur Betriebsstätte mit dem Firmenwagen: was über der Entfernungspauschale liegt; mindert den Gewinn nicht" },
  wegeKuerzung: { wofuer: "Kosten der Wege zur Betriebsstätte, aus den Kfz-Kosten herausgenommen" },
};

/** Jeder Text einer Tabelle mit seiner Kontonummer; Konten ohne Text bleiben weg und bekommen den allgemeinen Satz */
function eintraege(konten: unknown, texte: Record<string, Text>): [string, Text][] {
  return Object.entries(texte).flatMap(([weg, text]): [string, Text][] => {
    const konto = weg.split(".").reduce<unknown>((o, key) => (o as Record<string, unknown> | undefined)?.[key], konten);
    return typeof konto === "string" ? [[konto, text]] : [];
  });
}

/** Früher genannte Einträge gewinnen: Teilen sich zwei Rollen ein Konto, gilt der Text der ersten */
function texte(kr: Kontenrahmen): ReadonlyMap<string, Text> {
  const kategorien = Object.entries(EXPENSE_CATEGORIES).map(([key, k]): [string, Text] => [
    k[kr],
    { wofuer: kategorieText(key as ExpenseCategory), ...(hatEigenschaft(key, "aufwand") ? { steuer: "wie der Beleg" } : {}) },
  ]);
  const lohnbuero = Object.values<LohnbueroArtInfo>(LOHNBUERO_ARTEN).map((art): [string, Text] => [
    art[kr],
    { wofuer: `${LOHNBUERO_GRUPPEN[art.gruppe].titel}: ${art.label}`, ...(art.ust ? { steuer: `${art.ust / 100} %` } : {}) },
  ]);
  const vortrag = VORTRAG_ACCOUNTS[kr];
  const alle: [string, Text][] = [
    ...eintraege(ACCOUNTS[kr], ROLLEN),
    ...kategorien,
    ...eintraege(ASSET_ACCOUNTS[kr], ANLAGEN),
    ...eintraege(LOHN_KONTEN[kr], LOHN),
    [LOHN_SACHBEZUG_KONTEN[kr].sachzuwendungenGgf, { wofuer: "Dienstwagen der Geschäftsführer, die an der Gesellschaft beteiligt sind" }],
    ...eintraege(DARLEHEN_KONTEN[kr], DARLEHEN),
    ...eintraege(STEUER_KONTEN[kr], STEUERN),
    ...eintraege(OPENBUCH_KONTONUMMERN[kr], OPENBUCH),
    ...Object.values(PAUSCHALE_KONTEN).map((art): [string, Text] => [art[kr].konto, { wofuer: "Pauschalen ohne Beleg aus der Seite Pauschalen" }]),
    [PRIVATE_USE_ACCOUNTS[kr].mitUst, { wofuer: "Private Nutzung eines Betriebsfahrzeugs", steuer: "19 %" }],
    [PRIVATE_USE_ACCOUNTS[kr].ohneUst, { wofuer: "Private Nutzung eines Betriebsfahrzeugs, Teil ohne Umsatzsteuer", steuer: "ohne" }],
    [SACHENTNAHME_KONTEN[kr][1900], { wofuer: "Ware oder Leistungen, die du privat entnimmst", steuer: "19 %" }],
    [SACHENTNAHME_KONTEN[kr][700], { wofuer: "Ware, die du privat entnimmst", steuer: "7 %" }],
    [vortrag.gewinn, { wofuer: "Gewinne früherer Jahre, über die noch nicht beschlossen ist" }],
    [vortrag.verlust, { wofuer: "Verluste früherer Jahre" }],
    [SKONTO_KLEINUNTERNEHMER[kr].ab2026, { wofuer: "Skonto auf Rechnungen als Kleinunternehmer, ab 2026", steuer: "steuerfrei (§ 19 UStG)" }],
    ...lohnbuero,
  ];
  return new Map(alle.toReversed());
}

const TEXTE: Record<Kontenrahmen, ReadonlyMap<string, Text>> = { SKR03: texte("SKR03"), SKR04: texte("SKR04") };

const kategorieDes = (kr: Kontenrahmen, account: string): string | null => Object.values(EXPENSE_CATEGORIES).find((k) => k[kr] === account)?.label ?? null;

const steuerkonto = (kr: Kontenrahmen, account: string) =>
  Object.values(STEUER_KONTEN[kr]).includes(account as never) || JSON.stringify(KAPG_STEUER_KONTEN[kr]).includes(`"${account}"`);

function allgemein(kr: Kontenrahmen, account: string, art: Kontoart): string {
  if (istBankSachkonto(kr, account)) return "Geld auf einem weiteren Bankkonto";
  const frueher = fruehereKonten(kr).find((k) => k.konto === account);
  if (frueher) return `Früheres Konto${frueher.aenderung.bisJahr ? ` bis ${frueher.aenderung.bisJahr}` : ""}, heute ${frueher.heute}`;
  if (steuerkonto(kr, account)) return "Steuern und Nebenleistungen dazu";
  return { ertrag: "Erträge", aufwand: "Aufwendungen", bestand: "Bestand in der Bilanz" }[art];
}

/** `eltern`: Elternkategorie eines eigenen Kontos; es erbt Zweck, Steuer und Kategorie */
export function kontoAngaben(kontenrahmen: Kontenrahmen, account: string, eltern?: string | null): KontoAngaben {
  const info = eltern ? ownAccountParentInfo(eltern) : undefined;
  const konto = info?.[kontenrahmen] ?? account;
  const text = TEXTE[kontenrahmen].get(konto);
  const art = kontoart(kontenrahmen, account);
  return {
    art,
    klasse: kontenklasse(kontenrahmen, account),
    kategorie: kategorieDes(kontenrahmen, konto),
    wofuer: info ? `Eigenes Konto, zählt wie ${konto} ${info.label}` : (text?.wofuer ?? allgemein(kontenrahmen, account, art)),
    steuer: text?.steuer ?? null,
  };
}
