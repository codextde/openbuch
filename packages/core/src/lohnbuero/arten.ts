import { LOHN_KONTEN, LOHN_SACHBEZUG_KONTEN } from "../lohn-buchung.ts";
import type { Kontenrahmen } from "../kontenplan.ts";
import { isEinzelunternehmen, isKapitalgesellschaft, type Rechtsform } from "../rechtsform.ts";

/*
 * Zeilenarten der Lohnbuchung aus der Abrechnung eines Lohnbüros oder einer Steuerkanzlei (docs/lohnbuero.md): Haben rechnet
 * hier nichts nach, es bucht die Summen des Buchungsbelegs, den das Büro jeden Monat schickt.
 *
 * Konten aus dem DATEV-Kontenrahmen 2026, am Original geprüft (SKR03 Art.-Nr. 11174, SKR04 Art.-Nr. 11175). Zwei Paare
 * verwechselt man leicht: „Pauschale Steuer auf sonstige Bezüge“ ist für Fahrtkostenzuschüsse 4149 / 6069, für Direktversicherungen 4167 / 6147.
 *
 * Sachbezüge: Der Betrag ist brutto wie in der Lohnabrechnung, die Umsatzsteuer steckt darin (Abschn. 1.8 Abs. 8 Satz 2
 * und 3, Abschn. 15.23 Abs. 11 Satz 1 und 2 UStAE). Der gekürzte Listenpreis eines Elektrofahrzeugs und die Steuerfreiheit eines
 * Dienstrads gelten nur für die Lohnsteuer (Abschn. 15.23 Abs. 11 Satz 2 Nr. 1, Abschn. 15.24 Abs. 3 UStAE); dafür trägt eine Zeile
 * einen abweichenden Bruttowert für die Umsatzsteuer (buchung.ts).
 */

export type LohnbueroGruppe = "lohn" | "steuer" | "sozial" | "leistung" | "auszahlung" | "abzug" | "sachbezug" | "erstattung";

export const LOHNBUERO_GRUPPEN: Record<LohnbueroGruppe, { titel: string; seite: "soll" | "haben" }> = {
  lohn: { titel: "Löhne und Gehälter (brutto)", seite: "soll" },
  sozial: { titel: "Sozialabgaben des Arbeitgebers", seite: "soll" },
  steuer: { titel: "Pauschale Steuern des Arbeitgebers", seite: "soll" },
  leistung: { titel: "Weitere Leistungen an Beschäftigte", seite: "soll" },
  auszahlung: { titel: "Zu zahlen", seite: "haben" },
  abzug: { titel: "Einbehalte", seite: "haben" },
  sachbezug: { titel: "Sachbezüge (im Brutto enthalten, brutto mit Umsatzsteuer)", seite: "haben" },
  erstattung: { titel: "Erstattungen und Zuschüsse", seite: "haben" },
};

/** Wie das Konto in der EÜR zählt: Ausgaben für Personal, Einnahme mit Umsatzsteuer oder Einnahme ohne Umsatzsteuer */
export type LohnbueroEuer = "personal" | "steuerpflichtig" | "steuerfrei";

export interface LohnbueroArtInfo {
  gruppe: LohnbueroGruppe;
  label: string;
  SKR03: string;
  SKR04: string;
  /** Name des Kontos im DATEV-Kontenrahmen */
  konto: string;
  /** Position der E-Bilanz (HGB-Taxonomie 6.9 und 6.10); zwei Einträge: bei Soll- und bei Haben-Saldo */
  ebilanz: readonly [string] | readonly [string, string];
  euer: LohnbueroEuer;
  /** Umsatzsteuer, die im Betrag steckt, in Basispunkten; 0 = steuerbar ohne Umsatzsteuer (§ 19 Abs. 1 UStG). Fehlt sie, zählt die Zeile nicht als Umsatz */
  ust?: 1900 | 700 | 0;
  /** Nur in dieser Rechtsform: Kapitalgesellschaft oder Einzelunternehmen */
  nur?: "kapg" | "einzel";
  /** Die Zeile steht im Soll statt auf der Seite ihrer Gruppe */
  soll?: true;
  hilfe?: string;
}

const STAFF = "is.netIncome.regular.operatingTC.staff";
const COST = "is.netIncome.regular.operatingTC.otherCost";
const REVENUE = "is.netIncome.regular.operatingTC.otherOpRevenue";
const RECEIV = "bs.ass.currAss.receiv.other";
const LIAB = "bs.eqLiab.liab.other";

const k3 = LOHN_KONTEN.SKR03;
const k4 = LOHN_KONTEN.SKR04;

/** Gruppe, Bezeichnung, Name des Kontos, SKR03, SKR04, E-Bilanz; ohne Angabe zählt das Konto in der EÜR zu den Ausgaben für Personal */
function zeile(
  gruppe: LohnbueroGruppe,
  label: string,
  konto: string,
  SKR03: string,
  SKR04: string,
  ebilanz: string | readonly [string, string],
  weiteres: Partial<Pick<LohnbueroArtInfo, "euer" | "ust" | "nur" | "soll" | "hilfe">> = {},
): LohnbueroArtInfo {
  return { gruppe, label, konto, SKR03, SKR04, ebilanz: typeof ebilanz === "string" ? [ebilanz] : ebilanz, euer: "personal", ...weiteres };
}

export const LOHNBUERO_ARTEN = {
  gehaelter: zeile("lohn", "Gehälter", "Gehälter", k3.gehaelter, k4.gehaelter, `${STAFF}.salaries.misc`),
  loehne: zeile("lohn", "Löhne", "Löhne", "4110", "6010", `${STAFF}.salaries.misc`, { hilfe: "Stundenlohn, etwa in Werkstatt oder Gastronomie" }),
  minijob: zeile("lohn", "Minijobs", "Löhne für Minijobs", k3.minijob, k4.minijob, `${STAFF}.salaries.minijobs`),
  aushilfen: zeile("lohn", "Aushilfslöhne", "Aushilfslöhne", "4190", "6030", `${STAFF}.salaries.misc`, {
    hilfe: "Kurzfristige Aushilfen, die kein Minijob mit Verdienstgrenze sind",
  }),
  ggf: zeile(
    "lohn",
    "Gehalt beteiligter Geschäftsführer",
    "Geschäftsführergehälter der GmbH-Gesellschafter",
    k3.ggf,
    k4.ggf,
    `${STAFF}.salaries.managerPartner`,
    { nur: "kapg" },
  ),
  geschaeftsfuehrer: zeile("lohn", "Gehalt fremder Geschäftsführer", "Geschäftsführergehälter", "4127", "6027", `${STAFF}.salaries.misc`, {
    nur: "kapg",
    hilfe: "Ohne Anteile an der Gesellschaft",
  }),
  ehegatte: zeile("lohn", "Gehalt des Ehegatten", "Ehegattengehalt", "4125", "6050", `${STAFF}.salaries.misc`, { nur: "einzel" }),
  tantieme: zeile("lohn", "Tantiemen an Arbeitnehmer", "Tantiemen Arbeitnehmer", "4129", "6029", `${STAFF}.salaries.misc`),
  tantiemeGgf: zeile(
    "lohn",
    "Tantieme beteiligter Geschäftsführer",
    "Tantiemen Gesellschafter-Geschäftsführer",
    "4126",
    "6026",
    `${STAFF}.salaries.managerPartner`,
    { nur: "kapg" },
  ),
  vwlZuschuss: zeile("lohn", "Vermögenswirksame Leistungen", "Vermögenswirksame Leistungen", "4170", "6080", `${STAFF}.salaries.misc`, {
    hilfe: "Anteil des Arbeitgebers, wenn er nicht im Gehalt steckt",
  }),
  krankengeldzuschuss: zeile("lohn", "Krankengeldzuschüsse", "Krankengeldzuschüsse", "4150", "6070", `${STAFF}.salaries.misc`),
  freiwilligPflichtig: zeile(
    "lohn",
    "Freiwillige Leistungen, lohnsteuerpflichtig",
    "Freiwillige soziale Aufwendungen, lohnsteuerpflichtig",
    "4145",
    "6060",
    `${STAFF}.salaries.voluntayBenefits`,
  ),
  sozial: zeile("sozial", "Arbeitgeberanteil Sozialversicherung", "Gesetzliche soziale Aufwendungen", k3.sozial, k4.sozial, `${STAFF}.social.socExp.other`, {
    hilfe: "Mit den Umlagen U1, U2 und der Insolvenzgeldumlage",
  }),
  minijobSozial: zeile("sozial", "Abgaben für Minijobs", "Soziale Abgaben für Minijobber", k3.minijobSozial, k4.minijobSozial, `${STAFF}.social.socExp.other`, {
    hilfe: "Pauschalbeiträge und Umlagen an die Minijob-Zentrale",
  }),
  sonstigeSozial: zeile("sozial", "Sonstige soziale Abgaben", "Sonstige soziale Abgaben", "4141", "6170", `${STAFF}.social.socExp.other`),
  altersversorgung: zeile("sozial", "Betriebliche Altersversorgung", "Aufwendungen für Altersversorgung", "4165", "6140", `${STAFF}.social.pensions.other`, {
    hilfe: "Direktversicherung oder Pensionskasse, soweit der Arbeitgeber sie trägt",
  }),
  pauschsteuerMinijob: zeile(
    "steuer",
    "Pauschsteuer Minijobs (2 %)",
    "Pauschale Steuer für Minijobber",
    k3.minijobPauschsteuer,
    k4.minijobPauschsteuer,
    `${STAFF}.salaries.minijobs`,
    { hilfe: "Geht mit den Beiträgen an die Minijob-Zentrale" },
  ),
  pauschsteuerAushilfen: zeile("steuer", "Pauschale Lohnsteuer Aushilfen", "Pauschale Steuer für Aushilfen", "4199", "6040", `${STAFF}.salaries.misc`),
  pauschsteuerArbeitnehmer: zeile("steuer", "Pauschale Lohnsteuer Arbeitnehmer", "Pauschale Steuer für Arbeitnehmer", "4198", "6039", `${STAFF}.salaries.misc`),
  pauschsteuerGgf: zeile(
    "steuer",
    "Pauschale Lohnsteuer beteiligter Geschäftsführer",
    "Pauschale Steuer für Gesellschafter-Geschäftsführer",
    "4196",
    "6037",
    `${STAFF}.salaries.managerPartner`,
    { nur: "kapg" },
  ),
  pauschsteuerBezuege: zeile(
    "steuer",
    "Pauschale Lohnsteuer auf sonstige Bezüge",
    "Pauschale Steuer auf sonstige Bezüge (z. B. Fahrtkostenzuschüsse)",
    "4149",
    "6069",
    `${STAFF}.salaries.misc`,
    { hilfe: "Etwa 15 % auf Zuschüsse für Fahrten zur Arbeit" },
  ),
  pauschsteuerVersicherung: zeile(
    "steuer",
    "Pauschale Lohnsteuer auf Direktversicherungen",
    "Pauschale Steuer auf sonstige Bezüge (z. B. Direktversicherungen)",
    "4167",
    "6147",
    `${STAFF}.social.pensions.other`,
  ),
  freiwilligFrei: zeile(
    "leistung",
    "Freiwillige Leistungen, lohnsteuerfrei",
    "Freiwillige soziale Aufwendungen, lohnsteuerfrei",
    "4140",
    "6130",
    `${STAFF}.social.welfare`,
    { hilfe: "Etwa Kindergartenzuschuss oder Gesundheitsförderung" },
  ),
  fahrtkostenArbeit: zeile(
    "leistung",
    "Zuschuss für Fahrten zur Arbeit",
    "Fahrtkostenerstattung Wohnung/Arbeitsstätte",
    "4175",
    "6090",
    `${STAFF}.salaries.misc`,
  ),
  kilometergeld: zeile("leistung", "Kilometergeld (Dienstfahrten)", "Kilometergelderstattung Arbeitnehmer", "4668", "6668", `${COST}.employee`),
  reisekosten: zeile("leistung", "Reisekosten an Arbeitnehmer", "Reisekosten Arbeitnehmer", "4660", "6650", `${COST}.employee`, {
    hilfe: "Verpflegungspauschalen und Auslagen, die mit dem Lohn ausgezahlt werden",
  }),
  sachzuwendung: zeile(
    "leistung",
    "Sachbezüge als Aufwand",
    "Sachzuwendungen und Dienstleistungen an Arbeitnehmer",
    "4152",
    "6072",
    `${STAFF}.salaries.inKind`,
    { hilfe: "Nur wenn dein Büro Sachbezüge getrennt vom Gehalt ausweist" },
  ),
  netto: zeile("auszahlung", "Auszahlung an Beschäftigte", "Verbindlichkeiten aus Lohn und Gehalt", k3.verbLohn, k4.verbLohn, [
    `${RECEIV}.employees`,
    `${LIAB}.employees`,
  ]),
  lohnsteuer: zeile(
    "auszahlung",
    "Lohn- und Kirchensteuer, Soli",
    "Verbindlichkeiten aus Lohn- und Kirchensteuer",
    k3.verbLohnsteuer,
    k4.verbLohnsteuer,
    [`${RECEIV}.otherTaxRec`, `${LIAB}.theroffTax.otherTaxes`],
    { hilfe: "Der Betrag der Lohnsteuer-Anmeldung, mit pauschalen Steuern ohne Minijobs" },
  ),
  sozialversicherung: zeile(
    "auszahlung",
    "Beiträge zur Sozialversicherung",
    "Verbindlichkeiten im Rahmen der sozialen Sicherheit",
    k3.verbSv,
    k4.verbSv,
    [`${RECEIV}.socInsur`, `${LIAB}.thereoffSocSec`],
    { hilfe: "Je Krankenkasse eine Zeile, Minijob-Zentrale mit Pauschsteuer" },
  ),
  vermoegensbildung: zeile(
    "abzug",
    "Vermögensbildung",
    "Verbindlichkeiten aus Vermögensbildung",
    "1750",
    "3770",
    [`${RECEIV}.employees`, `${LIAB}.employees`],
    { hilfe: "Zahlst du an Bausparkasse, Fonds oder Versicherung" },
  ),
  einbehalt: zeile(
    "abzug",
    "Sonstige Einbehalte",
    "Verbindlichkeiten für Einbehaltungen von Arbeitnehmern",
    "1748",
    "3725",
    [`${RECEIV}.employees`, `${LIAB}.employees`],
    { hilfe: "Etwa eine Pfändung, die du an den Gläubiger überweist" },
  ),
  vorschuss: zeile("abzug", "Verrechneter Vorschuss", "Forderungen gegen Personal aus Lohn- und Gehaltsabrechnung", "1530", "1340", `${RECEIV}.employees`, {
    hilfe: "Vorschuss oder Überzahlung aus einem früheren Monat; eine neue Überzahlung mit Minus",
  }),
  sachbezugKfz: zeile(
    "sachbezug",
    "Firmenwagen",
    "Verrechnete sonstige Sachbezüge aus Fahrzeug-Gestellung 19 % USt",
    "8611",
    "4947",
    `${REVENUE}.ownConsumption.nonCashBenefitsCompCar`,
    { euer: "steuerpflichtig", ust: 1900 },
  ),
  sachbezugWaren19: zeile("sachbezug", "Waren zu 19 %", "Sachbezüge 19 % USt (Waren)", "8595", "4945", `${REVENUE}.ownConsumption.nonCashBenefitsOther`, {
    euer: "steuerpflichtig",
    ust: 1900,
  }),
  sachbezugWaren7: zeile("sachbezug", "Waren zu 7 %", "Sachbezüge 7 % USt (Waren)", "8591", "4941", `${REVENUE}.ownConsumption.nonCashBenefitsOther`, {
    euer: "steuerpflichtig",
    ust: 700,
  }),
  sachbezugSonstige19: zeile(
    "sachbezug",
    "Andere Sachbezüge zu 19 %",
    "Verrechnete sonstige Sachbezüge 19 % USt",
    "8613",
    "4948",
    `${REVENUE}.ownConsumption.nonCashBenefitsOther`,
    { euer: "steuerpflichtig", ust: 1900, hilfe: "Etwa ein Dienstrad zur privaten Nutzung" },
  ),
  sachbezugFrei: zeile(
    "sachbezug",
    "Sachbezüge ohne Umsatzsteuer",
    "Verrechnete sonstige Sachbezüge ohne Umsatzsteuer",
    "8614",
    "4949",
    `${REVENUE}.ownConsumption.nonCashBenefitsOther`,
    { euer: "steuerfrei", hilfe: "Etwa Gutscheine oder eine Unterkunft" },
  ),
  // Dasselbe Konto wie ohne Umsatzsteuer. Der Schlüssel KU hält fest, dass der Umsatz zum Gesamtumsatz zählt (§ 19 Abs. 2 UStG); ein
  // Gutschein ist kein Umsatz des Arbeitgebers, eine Unterkunft nach § 19 Abs. 2 Satz 1 Nr. 1 UStG ausgenommen
  sachbezugKleinunternehmer: zeile(
    "sachbezug",
    "Firmenwagen, Waren und Nutzung (Kleinunternehmer)",
    "Verrechnete sonstige Sachbezüge ohne Umsatzsteuer",
    "8614",
    "4949",
    `${REVENUE}.ownConsumption.nonCashBenefitsOther`,
    { euer: "steuerfrei", ust: 0, hilfe: "Zählt zur Umsatzgrenze der Kleinunternehmer, Gutscheine nicht" },
  ),
  aagErstattung: zeile(
    "erstattung",
    "Erstattung der Krankenkasse (U1, U2)",
    "Erstattungen Aufwendungsausgleichsgesetz",
    "2749",
    "4972",
    `${REVENUE}.miscellaneous`,
    { euer: "steuerfrei", hilfe: "Entgeltfortzahlung bei Krankheit oder Mutterschaft" },
  ),
  aagForderung: zeile(
    "erstattung",
    "Noch offene Erstattung der Krankenkasse",
    "Forderungen gegenüber Krankenkassen aus Aufwendungsausgleichsgesetz",
    "1520",
    "1369",
    [`${RECEIV}.socInsur`, `${LIAB}.thereoffSocSec`],
    { euer: "steuerfrei", soll: true, hilfe: "Nur wenn die Kasse das Geld überweist und nicht mit den Beiträgen verrechnet" },
  ),
  kugForderung: zeile(
    "erstattung",
    "Kurzarbeitergeld, das die Agentur für Arbeit noch erstattet",
    "Forderungen gegenüber Bundesagentur für Arbeit",
    k3.kurzarbeit,
    k4.kurzarbeit,
    [`${RECEIV}.socInsur`, `${LIAB}.thereoffSocSec`],
    { euer: "steuerfrei", soll: true, hilfe: "Was du mit dem Lohn ausgezahlt hast; es kostet dich nichts" },
  ),
  arbeitsagentur: zeile("erstattung", "Zuschüsse der Agentur für Arbeit", "Zuschüsse der Agenturen für Arbeit", "4155", "6075", `${STAFF}.salaries.misc`),
} satisfies Record<string, LohnbueroArtInfo>;

export type LohnbueroArt = keyof typeof LOHNBUERO_ARTEN;

export const LOHNBUERO_ART_KEYS = Object.keys(LOHNBUERO_ARTEN) as [LohnbueroArt, ...LohnbueroArt[]];

export const lohnbueroArt = (art: LohnbueroArt): LohnbueroArtInfo => LOHNBUERO_ARTEN[art];

/** Seite, auf der ein positiver Betrag der Zeilenart steht */
export function lohnbueroSeite(art: LohnbueroArt): "soll" | "haben" {
  const info = lohnbueroArt(art);
  return info.soll ? "soll" : LOHNBUERO_GRUPPEN[info.gruppe].seite;
}

/** Ob es die Zeilenart in der Rechtsform gibt: beteiligte Geschäftsführer nur in GmbH und UG, Ehegattengehalt nur im Einzelunternehmen */
export function lohnbueroArtErlaubt(art: LohnbueroArt, rechtsform: Rechtsform): boolean {
  const { nur } = lohnbueroArt(art);
  return nur === undefined || (nur === "kapg" ? isKapitalgesellschaft(rechtsform) : isEinzelunternehmen(rechtsform));
}

function jeKonto<T>(kontenrahmen: Kontenrahmen, wert: (info: LohnbueroArtInfo) => T): Record<string, T> {
  return Object.fromEntries(LOHNBUERO_ART_KEYS.map((art) => [LOHNBUERO_ARTEN[art][kontenrahmen], wert(LOHNBUERO_ARTEN[art])]));
}

const beide = <T>(bau: (kontenrahmen: Kontenrahmen) => T): Record<Kontenrahmen, T> => ({ SKR03: bau("SKR03"), SKR04: bau("SKR04") });

/** Konten je Zeilenart, in beiden Kontenrahmen gleich aufgebaut (für die Übertragung bei einem Wechsel) */
export const LOHNBUERO_KONTEN: Record<Kontenrahmen, Record<LohnbueroArt, string>> = beide(
  (kr) => Object.fromEntries(LOHNBUERO_ART_KEYS.map((art) => [art, LOHNBUERO_ARTEN[art][kr]])) as Record<LohnbueroArt, string>,
);

/** Namen der Konten, wie sie im Journal stehen */
export const LOHNBUERO_KONTO_NAMEN: Record<Kontenrahmen, Record<string, string>> = beide((kr) => jeKonto(kr, (info) => info.konto));

const EUER: Record<Kontenrahmen, Record<string, LohnbueroEuer>> = beide((kr) => jeKonto(kr, (info) => info.euer));

/**
 * Wie ein Konto der Lohnbuchung in der EÜR zählt; null, wenn es keins ist. Der Dienstwagen aus der eigenen Abrechnung (#3052)
 * steht auf denselben Konten wie der eines Lohnbüros, nur beim beteiligten Geschäftsführer auf einem eigenen.
 */
export function lohnbueroEuer(kontenrahmen: Kontenrahmen, account: string): LohnbueroEuer | null {
  if (account === LOHN_SACHBEZUG_KONTEN[kontenrahmen].sachzuwendungenGgf) return "personal";
  return EUER[kontenrahmen][account] ?? null;
}

/** Verbindlichkeiten und Forderungen der Lohnbuchung, deren Veränderung die Gegenprobe der EÜR nach der DATEV-Formel mitzählt */
export function lohnbueroBestandskonten(kontenrahmen: Kontenrahmen): string[] {
  const k = LOHNBUERO_KONTEN[kontenrahmen];
  return [k.netto, k.lohnsteuer, k.sozialversicherung, k.vermoegensbildung, k.einbehalt, k.vorschuss, k.aagForderung, k.kugForderung];
}
