import {
  type Beschaeftigungsart,
  type Bestandteil,
  JAHRESAUSGLEICH,
  KURZARBEIT_LOHNART,
  nachDemNetto,
  pauschaleSteuern,
  PAUSCHSTEUER_SELBST,
} from "./lohnabrechnung/index.ts";
import { istStundenlohn, istZuschlag, VERRECHNUNG } from "./lohnarten.ts";
import { type Cents, roundHalfAwayFromZero } from "./money.ts";
import { NUTZUNGSENTGELT, type SachbezugUmsatz, umsatzBrutto, umsatzDerSachbezuege } from "./openbuch/lohn-dienstwagen.ts";
import { foerderbetragAus, vorsorgeBeitrag } from "./openbuch/lohn-vorsorge.ts";
import { VWL_ABZUG, VWL_ZUSCHUSS } from "./openbuch/lohn-vwl.ts";
import { ACCOUNTS } from "./kontenplan.ts";
import type { Kontenrahmen, PostingLine } from "./posting.ts";
import { isGmbhOderUg, type Rechtsform } from "./rechtsform.ts";

/*
 * Buchung einer festgeschriebenen Lohnabrechnung (docs/lohn-buchung.md): Aufwand brutto und Aufwand des Arbeitgebers
 * an die Verbindlichkeiten gegenüber Beschäftigtem, Finanzamt und Einzugsstelle. Bezahlt werden sie im Bankabgleich
 * (Zuordnungen „Lohn/Gehalt“, „Lohnsteuer an das Finanzamt“, „SV-Beiträge“, posting.ts).
 *
 * Konten aus dem DATEV-Kontenrahmen 2026, am Original geprüft (SKR03 Art.-Nr. 11174, SKR04 Art.-Nr. 11175):
 * - SKR03 4120 / SKR04 6020 „Gehälter“, 4124 / 6024 „Geschäftsführergehälter der GmbH-Gesellschafter“,
 *   4130 / 6110 „Gesetzliche soziale Aufwendungen“;
 * - Minijob: 4195 / 6035 „Löhne für Minijobs“, 4194 / 6036 „Pauschale Steuer für Minijobber“, 4144 / 6171 „Soziale
 *   Abgaben für Minijobber“. Der Plan nannte 4190 / 6030 „Aushilfslöhne“ und 4199 / 6040 „Pauschale Steuer für
 *   Aushilfen“; der Kontenrahmen 2026 hat für Minijobs eigene Konten, und die E-Bilanz fragt sie getrennt ab
 *   (Mussfeld „Löhne und Gehälter für Minijobs“);
 * - SKR03 1740 / SKR04 3720 „Verbindlichkeiten aus Lohn und Gehalt“, 1741 / 3730 „Verbindlichkeiten aus Lohn- und
 *   Kirchensteuer“, 1742 / 3740 „Verbindlichkeiten im Rahmen der sozialen Sicherheit“. Achtung: SKR03 3730 ist
 *   „Erhaltene Skonti“ (ACCOUNTS.skontiErhalten), nur SKR04 3730 ist die Lohnsteuer.
 *
 * Kurzfristig Beschäftigte: 4190 / 6030 „Aushilfslöhne“ und 4199 / 6040 „Pauschale Steuer für Aushilfen“ (25 % nach § 40a Abs. 1
 * EStG), ihre Umlagen stehen bei den gesetzlichen sozialen Aufwendungen.
 *
 * Bezüge daneben: 4110 / 6010 „Löhne“ beim Stundenlohn, 4129 / 6029 „Tantiemen Arbeitnehmer“, 4145 / 6060 und 4140 / 6130
 * „Freiwillige soziale Aufwendungen“ lohnsteuerpflichtig und -frei, 4198 / 6039 „Pauschale Steuer für Arbeitnehmer“, 4660 / 6650
 * „Reisekosten Arbeitnehmer“ für Auslagen, 1530 / 1340 „Forderungen gegen Personal aus Lohn- und Gehaltsabrechnung“ für
 * Vorschüsse, 1748 / 3725 „Verbindlichkeiten für Einbehaltungen von Arbeitnehmern“. Ein Sachbezug außer dem Dienstwagen
 * wird nicht gebucht: Seine Kosten stehen schon mit dem Beleg im Aufwand. Ein Abschlag ist gezahlter Lohn und mindert wie die Überweisung 1740 / 3720.
 *
 * Kurzarbeitergeld zahlt der Betrieb nur aus: 1544 / 1457 „Forderungen gegenüber Bundesagentur für Arbeit“, bis die Agentur es
 * erstattet (Konten nach Haufe HI2148819). Krankengeld in seiner Höhe schuldet die Krankenkasse; es steht mit ihren übrigen
 * Erstattungen auf 1520 / 1369. Aufwand sind nur die Beiträge aus dem fiktiven Entgelt.
 *
 * Die einheitliche Pauschsteuer im Minijob zieht die Deutsche Rentenversicherung Knappschaft-Bahn-See mit den Beiträgen ein
 * (§ 40a Abs. 6 Satz 1 EStG, https://www.gesetze-im-internet.de/estg/__40a.html); sie steht deshalb mit den Beiträgen auf
 * dem Konto der sozialen Sicherheit, nicht bei der Lohnsteuer.
 */

export const LOHN_KONTEN = {
  SKR03: {
    gehaelter: "4120",
    ggf: "4124",
    minijob: "4195",
    minijobPauschsteuer: "4194",
    sozial: "4130",
    minijobSozial: "4144",
    aushilfen: "4190",
    aushilfenPauschsteuer: "4199",
    loehne: "4110",
    tantieme: "4129",
    freiwilligPflichtig: "4145",
    freiwilligFrei: "4140",
    pauschsteuer: "4198",
    auslagen: "4660",
    vorschuss: "1530",
    kurzarbeit: "1544",
    krankengeldKug: "1520",
    einbehalt: "1748",
    verbLohn: "1740",
    verbLohnsteuer: "1741",
    verbSv: "1742",
  },
  SKR04: {
    gehaelter: "6020",
    ggf: "6024",
    minijob: "6035",
    minijobPauschsteuer: "6036",
    sozial: "6110",
    minijobSozial: "6171",
    aushilfen: "6030",
    aushilfenPauschsteuer: "6040",
    loehne: "6010",
    tantieme: "6029",
    freiwilligPflichtig: "6060",
    freiwilligFrei: "6130",
    pauschsteuer: "6039",
    auslagen: "6650",
    vorschuss: "1340",
    kurzarbeit: "1457",
    krankengeldKug: "1369",
    einbehalt: "3725",
    verbLohn: "3720",
    verbLohnsteuer: "3730",
    verbSv: "3740",
  },
} as const satisfies Record<Kontenrahmen, Record<string, string>>;

export const LOHN_KONTO_NAMEN: Record<Kontenrahmen, Record<string, string>> = {
  SKR03: {
    "4120": "Gehälter",
    "4124": "Geschäftsführergehälter der GmbH-Gesellschafter",
    "4130": "Gesetzliche soziale Aufwendungen",
    "4144": "Soziale Abgaben für Minijobber",
    "4194": "Pauschale Steuer für Minijobber",
    "4195": "Löhne für Minijobs",
    "4190": "Aushilfslöhne",
    "4199": "Pauschale Steuer für Aushilfen",
    "4110": "Löhne",
    "4129": "Tantiemen Arbeitnehmer",
    "4140": "Freiwillige soziale Aufwendungen, lohnsteuerfrei",
    "4145": "Freiwillige soziale Aufwendungen, lohnsteuerpflichtig",
    "4198": "Pauschale Steuer für Arbeitnehmer",
    "4660": "Reisekosten Arbeitnehmer",
    "1530": "Forderungen gegen Personal aus Lohn- und Gehaltsabrechnung",
    "1544": "Forderungen gegenüber Bundesagentur für Arbeit",
    "1520": "Forderungen gegenüber Krankenkassen aus Aufwendungsausgleichsgesetz",
    "1748": "Verbindlichkeiten für Einbehaltungen von Arbeitnehmern",
    "1740": "Verbindlichkeiten aus Lohn und Gehalt",
    "1741": "Verbindlichkeiten aus Lohn- und Kirchensteuer",
    "1742": "Verbindlichkeiten im Rahmen der sozialen Sicherheit",
  },
  SKR04: {
    "6020": "Gehälter",
    "6024": "Geschäftsführergehälter der GmbH-Gesellschafter",
    "6110": "Gesetzliche soziale Aufwendungen",
    "6171": "Soziale Abgaben für Minijobber",
    "6036": "Pauschale Steuer für Minijobber",
    "6035": "Löhne für Minijobs",
    "6030": "Aushilfslöhne",
    "6040": "Pauschale Steuer für Aushilfen",
    "6010": "Löhne",
    "6029": "Tantiemen Arbeitnehmer",
    "6130": "Freiwillige soziale Aufwendungen, lohnsteuerfrei",
    "6060": "Freiwillige soziale Aufwendungen, lohnsteuerpflichtig",
    "6039": "Pauschale Steuer für Arbeitnehmer",
    "6650": "Reisekosten Arbeitnehmer",
    "1340": "Forderungen gegen Personal aus Lohn- und Gehaltsabrechnung",
    "1457": "Forderungen gegenüber Bundesagentur für Arbeit",
    "1369": "Forderungen gegenüber Krankenkassen aus Aufwendungsausgleichsgesetz",
    "3725": "Verbindlichkeiten für Einbehaltungen von Arbeitnehmern",
    "3720": "Verbindlichkeiten aus Lohn und Gehalt",
    "3730": "Verbindlichkeiten aus Lohn- und Kirchensteuer",
    "3740": "Verbindlichkeiten im Rahmen der sozialen Sicherheit",
  },
};

/** Was die Buchung von einer Abrechnung braucht (Spalten von `payslips`) */
export interface LohnBuchungsAbrechnung {
  art: Beschaeftigungsart;
  /** Kurzfristig beschäftigt (Art `minijob`) */
  kurzfristig?: boolean;
  /** Geschäftsführung einer Kapitalgesellschaft ohne Beteiligung (Art `beschaeftigt`) */
  geschaeftsfuehrung?: boolean;
  /** Bezüge und Abzüge; ohne Angabe ein Gehalt in Höhe des Bruttos */
  bestandteile?: readonly Bestandteil[];
  brutto: Cents;
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  /** Anteile des Beschäftigten zur Sozialversicherung */
  svArbeitnehmer: Cents;
  /** Aufwand des Arbeitgebers über den Lohn hinaus: Anteile, Umlagen und Pauschsteuer */
  svArbeitgeber: Cents;
  /** Pauschsteuer im Minijob, in `svArbeitgeber` enthalten */
  pauschsteuer: Cents;
  netto: Cents;
  /** Netto und Zuschuss des Arbeitgebers zur privaten Kranken- und Pflegeversicherung */
  auszahlung: Cents;
}

/*
 * Sachbezug Dienstwagen und steuerfreier Fahrtkostenzuschuss (#3052), Konten aus dem DATEV-Kontenrahmen 2026 (SKR03
 * Art.-Nr. 11174 S. 22 und 27, SKR04 Art.-Nr. 11175 S. 18, 21 und 22): SKR03 4152 / SKR04 6072 „Sachzuwendungen und
 * Dienstleistungen an Arbeitnehmer“, 4153 / 6073 dasselbe „an Gesellschafter-Geschäftsführer“, 4175 / 6090
 * „Fahrtkostenerstattung Wohnung/Arbeitsstätte“, 8611 / 4947 „Verrechnete sonstige Sachbezüge aus Fahrzeug-Gestellung
 * 19 % USt“ (Automatikkonto, sonstige betriebliche Erträge) und 8614 / 4949 „Verrechnete sonstige Sachbezüge ohne
 * Umsatzsteuer“. Kein Nebenbuch: Anders als LOHN_KONTEN bleiben die Konten für freie Buchungen offen, etwa für einen
 * Gutschein an Beschäftigte auf 4152.
 *
 * Die Überlassung des Fahrzeugs an Beschäftigte ist eine Leistung gegen Arbeitsleistung. Bemessen nach den lohnsteuerlichen
 * Werten (1 % des Listenpreises, 0,03 % je Entfernungskilometer) gelten diese als Bruttowerte, aus denen die Umsatzsteuer
 * herauszurechnen ist, ohne den Abschlag von 20 % für Kosten ohne Vorsteuer, den es nur für die Privatnutzung durch den
 * Unternehmer gibt (UStAE 15.23 Abs. 11 Satz 2 Nr. 1; so rechnet auch das Umsatzsteuer-Handbuch 2022 des BMF:
 * 6.480 € → 1.034,62 € Steuer). Weicht die Bemessung vom Sachbezug ab, etwa beim Elektroauto mit dem vollen Listenpreis (UStAE
 * 15.23 Abs. 11 Satz 2 Nr. 1 Satz 1), steht sie an den Bezügen (`umsatz`): Aufwand und Erlös folgen dann ihr. Der Aufwand ist
 * der Wert der Arbeitsleistung für das Fahrzeug; ein Nutzungsentgelt aus dem Netto mindert ihn.
 */
export const LOHN_SACHBEZUG_KONTEN = {
  SKR03: { sachzuwendungen: "4152", sachzuwendungenGgf: "4153", fahrtkosten: "4175", kfz: "8611", kfzOhneUst: "8614" },
  SKR04: { sachzuwendungen: "6072", sachzuwendungenGgf: "6073", fahrtkosten: "6090", kfz: "4947", kfzOhneUst: "4949" },
} as const satisfies Record<Kontenrahmen, Record<string, string>>;

export const LOHN_SACHBEZUG_KONTO_NAMEN: Record<Kontenrahmen, Record<string, string>> = {
  SKR03: {
    "4152": "Sachzuwendungen und Dienstleistungen an Arbeitnehmer",
    "4153": "Sachzuwendungen und Dienstleistungen an Gesellschafter-Geschäftsführer",
    "4175": "Fahrtkostenerstattung - Wohnung/Arbeitsstätte",
    "8611": "Verrechnete sonstige Sachbezüge aus Fahrzeug-Gestellung 19 % USt",
    "8614": "Verrechnete sonstige Sachbezüge ohne Umsatzsteuer",
  },
  SKR04: {
    "6072": "Sachzuwendungen und Dienstleistungen an Arbeitnehmer",
    "6073": "Sachzuwendungen und Dienstleistungen an Gesellschafter-Geschäftsführer",
    "6090": "Fahrtkostenerstattung Wohnung/Arbeitsstätte",
    "4947": "Verrechnete sonstige Sachbezüge aus Fahrzeug-Gestellung 19 % USt",
    "4949": "Verrechnete sonstige Sachbezüge ohne Umsatzsteuer",
  },
};

/**
 * Verträge der Beschäftigten, dieselben Konten wie in der Lohnbuchung aus dem Lohnbüro (LOHNBUERO_ARTEN): „Aufwendungen für
 * Altersversorgung“, „Vermögenswirksame Leistungen“ und „Verbindlichkeiten aus Vermögensbildung“. Beiträge zur Betriebsrente gehen
 * wie eine Pfändung über „Verbindlichkeiten für Einbehaltungen von Arbeitnehmern“ an den Anbieter; ein Förderbetrag (§ 100 EStG)
 * mindert die Lohnsteuer an das Finanzamt und den Aufwand.
 */
const VERTRAG_KONTEN = {
  SKR03: { altersversorgung: "4165", vwl: "4170", vermoegensbildung: "1750" },
  SKR04: { altersversorgung: "6140", vwl: "6080", vermoegensbildung: "3770" },
} as const satisfies Record<Kontenrahmen, Record<string, string>>;

/** Sachbezug Dienstwagen und steuerfreier Fahrtkostenzuschuss einer Abrechnung, beide im Brutto enthalten (#3052) */
export interface LohnSachbezug {
  /** Überlassung eines Fahrzeugs für Privatfahrten und Wege zur ersten Tätigkeitsstätte; nach dem Netto abgezogen */
  sachbezugKfz: Cents;
  /** Steuerfreier Zuschuss zu den Fahrten zur Arbeit, etwa ein Jobticket (§ 3 Nr. 15 EStG); mit dem Lohn ausgezahlt */
  fahrtkostenzuschuss: Cents;
  /** Kleinunternehmer im abgerechneten Monat: Sachbezug ohne Umsatzsteuer (§ 19 Abs. 1 UStG) */
  kleinunternehmer: boolean;
}

const OHNE_SACHBEZUG: LohnSachbezug = { sachbezugKfz: 0, fahrtkostenzuschuss: 0, kleinunternehmer: false };

export type LohnBuchungErgebnis = { ok: true; lines: PostingLine[] } | { ok: false; meldung: string };

const soll = (account: string, amount: Cents): PostingLine => ({ account, debit: amount, credit: 0, taxCode: null });
const haben = (account: string, amount: Cents): PostingLine => ({ account, debit: 0, credit: amount, taxCode: null });
const betrag = (n: number) => Number.isSafeInteger(n) && n >= 0;

/** Posten nach dem Netto und Zuschuss zur privaten Krankenversicherung; ohne Bestandteile nennt nur `sb` den Sachbezug */
function nachNetto(a: LohnBuchungsAbrechnung, sb: LohnSachbezug) {
  const { posten, zuschuss } = nachDemNetto({ ...a, bestandteile: a.bestandteile ?? [] });
  return { posten, zuschuss: a.bestandteile?.length ? zuschuss : zuschuss + sb.sachbezugKfz };
}

/** Was sich an der Abrechnung nicht buchen lässt; null = buchbar */
function nichtBuchbar(a: LohnBuchungsAbrechnung, rechtsform: Rechtsform, sb: LohnSachbezug): string | null {
  const werte = [a.brutto, a.lohnsteuer, a.soli, a.kirchensteuer, a.svArbeitnehmer, a.svArbeitgeber, a.pauschsteuer, a.netto, a.auszahlung];
  if (![...werte, sb.sachbezugKfz, sb.fahrtkostenzuschuss].every(betrag)) return "Die Abrechnung enthält ungültige Beträge.";
  if (sb.sachbezugKfz + sb.fahrtkostenzuschuss > a.brutto)
    return "Sachbezug Dienstwagen und Fahrtkostenzuschuss sind Teil des Bruttos und können zusammen nicht höher sein.";
  if (a.brutto - a.lohnsteuer - a.soli - a.kirchensteuer - a.svArbeitnehmer !== a.netto)
    return "Brutto, Abzüge und Netto der Abrechnung passen nicht zusammen.";
  if (a.pauschsteuer > a.svArbeitgeber || (a.pauschsteuer > 0 && a.art !== "minijob")) return "Eine Pauschsteuer gibt es nur im Minijob.";
  if (a.art === "ggf" && !isGmbhOderUg(rechtsform)) {
    return "Einen Gesellschafter-Geschäftsführer gibt es nur in GmbH und UG; im Einzelunternehmen ist der Lohn des Inhabers eine Entnahme.";
  }
  // Der Zuschuss nach § 257 SGB V und § 61 SGB XI ist gesetzlicher Sozialaufwand und geht mit dem Netto an den Beschäftigten
  const { zuschuss } = nachNetto(a, sb);
  if (zuschuss < 0 || (zuschuss > 0 && a.art !== "beschaeftigt")) {
    return sb.sachbezugKfz > 0 || zuschuss < 0
      ? "Die Auszahlung muss das Netto abzüglich des Sachbezugs Dienstwagen sein."
      : "Eine Auszahlung über das Netto hinaus gibt es nur mit Zuschuss zur privaten Krankenversicherung oder zum Versorgungswerk Beschäftigter.";
  }
  return null;
}

type LohnKonto = keyof (typeof LOHN_KONTEN)["SKR03"];

/**
 * Zuschüsse mit eigenem Aufwandskonto, dieselben wie in der Lohnbuchung aus dem Lohnbüro (LOHNBUERO_ARTEN): „Fahrtkostenerstattung
 * Wohnung/Arbeitsstätte“ und „Kilometergelderstattung Arbeitnehmer“
 */
const FAHRTKOSTEN = { SKR03: "4175", SKR04: "6090" };
const ZUSCHUSS_KONTEN: Record<string, Record<Kontenrahmen, string>> = {
  jobticket: FAHRTKOSTEN,
  fahrtkosten: FAHRTKOSTEN,
  kilometergeld: { SKR03: "4668", SKR04: "6668" },
};
function zuschusskonto(b: Bestandteil, kontenrahmen: Kontenrahmen): string | undefined {
  if (b.lohnart === VWL_ZUSCHUSS) return VERTRAG_KONTEN[kontenrahmen].vwl;
  if (b.lohnart === VWL_ABZUG) return VERTRAG_KONTEN[kontenrahmen].vermoegensbildung;
  return ZUSCHUSS_KONTEN[b.lohnart ?? ""]?.[kontenrahmen];
}

/** Aufwandskonto eines Bezugs neben dem Konto der Beschäftigungsart */
function aufwandskonto(b: Bestandteil, a: LohnBuchungsAbrechnung, stundenlohn: boolean): LohnKonto {
  if (a.art === "ggf") return "ggf";
  if (a.art === "minijob") return a.kurzfristig ? "aushilfen" : "minijob";
  if (b.pauschal && !b.pauschalBesteuert) return "freiwilligPflichtig";
  // Nach einem Abkommen oder dem Auslandstätigkeitserlass freigestellter Lohn bleibt Gehalt (§ 275 Abs. 2 Nr. 6 Buchst. a HGB)
  if (!b.steuerpflichtig && !b.freistellung && !b.pauschalBesteuert && !istZuschlag(b.lohnart) && b.lohnart !== "mutterschaftszuschuss")
    return "freiwilligFrei";
  if (b.lohnart === "tantieme") return "tantieme";
  return stundenlohn ? "loehne" : "gehaelter";
}

/** Gehalt einer Geschäftsführung ohne Beteiligung, dasselbe Konto wie in der Lohnbuchung aus dem Lohnbüro (LOHNBUERO_ARTEN) */
const GESCHAEFTSFUEHRERGEHAELTER = { SKR03: "4127", SKR04: "6027" };

/** Konto der pauschalen Steuer auf den Lohn selbst */
const lohnpauschsteuer = (a: LohnBuchungsAbrechnung): LohnKonto =>
  a.kurzfristig ? "aushilfenPauschsteuer" : a.art === "minijob" ? "minijobPauschsteuer" : "pauschsteuer";

/** Gegenkonto eines Postens nach dem Netto */
function nettokonto({ lohnart, betrag }: Bestandteil, a: LohnBuchungsAbrechnung): LohnKonto {
  // Was die Person selbst trägt, ist kein Aufwand
  if (lohnart === PAUSCHSTEUER_SELBST) return lohnpauschsteuer(a);
  // Der Unterschied steht seit der Korrektur auf der Verbindlichkeit des alten Monats
  if (lohnart === "abschlag" || lohnart === VERRECHNUNG.korrektur) return "verbLohn";
  // Die Erstattung ist der einbehaltenen Lohnsteuer zu entnehmen (§ 42b Abs. 3 Satz 2 EStG)
  if (lohnart === JAHRESAUSGLEICH) return "verbLohnsteuer";
  if (lohnart === "vorschuss" || lohnart === VERRECHNUNG.vorschuss || lohnart === VERRECHNUNG.ueberzahlung) return "vorschuss";
  if (lohnart === KURZARBEIT_LOHNART.kug) return "kurzarbeit";
  if (lohnart === KURZARBEIT_LOHNART.krankengeld) return "krankengeldKug";
  return betrag > 0 ? "auslagen" : "einbehalt";
}

/**
 * Erlös aus dem Sachbezug Dienstwagen: herausgerechnete Umsatzsteuer, kaufmännisch gerundet wie die freie Buchung
 * (freieBuchungPosting); Netto und Steuer tragen den Steuerschlüssel, damit die Voranmeldung sie in Kz 81 zählt. Als
 * Kleinunternehmer der ganze Wert ohne Steuer.
 */
function sachbezugErloes(sb: LohnSachbezug, umsatz: SachbezugUmsatz | null, kontenrahmen: Kontenrahmen): PostingLine[] {
  const k = LOHN_SACHBEZUG_KONTEN[kontenrahmen];
  const brutto = umsatz ? umsatzBrutto(umsatz) : sb.sachbezugKfz;
  if (brutto === 0) return [];
  if (sb.kleinunternehmer) return [haben(k.kfzOhneUst, brutto)];
  const steuer = umsatz?.steuer ?? roundHalfAwayFromZero((brutto * 1900) / 11_900);
  return [
    { ...haben(k.kfz, brutto - steuer), taxCode: "USt19" },
    { ...haben(ACCOUNTS[kontenrahmen].ust[1900], steuer), taxCode: "USt19" },
  ];
}

/**
 * Buchungssatz einer Abrechnung: Aufwand an Verbindlichkeiten, ohne Steuerschlüssel (Lohn ist keine Leistung im Sinne des
 * UStG). Zeilen mit 0 € entfallen, Beträge auf demselben Konto und derselben Seite stehen in einer Zeile. Mit Sachbezug
 * Dienstwagen bzw. Fahrtkostenzuschuss (#3052) gehen diese Teile des Bruttos auf eigene Konten; der Sachbezug ist zugleich
 * ein Erlös mit Umsatzsteuer und mindert die Auszahlung.
 */
export function lohnBuchung(
  a: LohnBuchungsAbrechnung,
  kontenrahmen: Kontenrahmen,
  rechtsform: Rechtsform,
  sb: LohnSachbezug = OHNE_SACHBEZUG,
): LohnBuchungErgebnis {
  const fehler = nichtBuchbar(a, rechtsform, sb);
  if (fehler) return { ok: false, meldung: fehler };
  const k = LOHN_KONTEN[kontenrahmen];
  const s = LOHN_SACHBEZUG_KONTEN[kontenrahmen];
  const bestandteile = a.bestandteile ?? [];
  const { posten, zuschuss } = nachNetto(a, sb);
  const umsatz = umsatzDerSachbezuege(bestandteile);
  const sachkonto = a.art === "ggf" ? s.sachzuwendungenGgf : s.sachzuwendungen;
  const geld = bestandteile.filter((b) => b.gesamtbrutto && b.wirkung === undefined && !b.sachbezug);
  const stundenlohn = geld.some((b) => istStundenlohn(b.lohnart));
  const pauschaleSumme = (b: readonly Bestandteil[]) => {
    const { p25, p30 } = pauschaleSteuern(b);
    return p25.lohnsteuer + p25.soli + p25.kirchensteuer + p30.lohnsteuer + p30.soli + p30.kirchensteuer;
  };
  const pauschal = pauschaleSumme(bestandteile);
  const aufLohn = pauschaleSumme(bestandteile.filter((b) => b.pauschalBesteuert));
  const minijob = a.art === "minijob";
  const [vorsorge, foerderbetrag] = [vorsorgeBeitrag(bestandteile), foerderbetragAus(bestandteile)];
  const barlohn = a.brutto - sb.sachbezugKfz - sb.fahrtkostenzuschuss;
  const lohnkonto = (b: Bestandteil) => {
    const konto = aufwandskonto(b, a, stundenlohn);
    return a.geschaeftsfuehrung && (konto === "gehaelter" || konto === "loehne") ? GESCHAEFTSFUEHRERGEHAELTER[kontenrahmen] : k[konto];
  };
  const bewegungen: [string, Cents][] = [
    ...(bestandteile.length > 0
      ? geld.map((b): [string, Cents] => [zuschusskonto(b, kontenrahmen) ?? lohnkonto(b), b.betrag])
      : [[k[a.art === "ggf" ? "ggf" : minijob ? (a.kurzfristig ? "aushilfen" : "minijob") : "gehaelter"], barlohn] satisfies [string, Cents]]),
    [sachkonto, umsatz ? umsatzBrutto(umsatz) : sb.sachbezugKfz],
    [s.fahrtkosten, bestandteile.length > 0 ? 0 : sb.fahrtkostenzuschuss],
    [minijob && !a.kurzfristig ? k.minijobSozial : k.sozial, a.svArbeitgeber - a.pauschsteuer + zuschuss],
    [k.minijobPauschsteuer, a.pauschsteuer],
    [k.pauschsteuer, pauschal - aufLohn],
    [k[lohnpauschsteuer(a)], aufLohn],
    ...posten.map((b): [string, Cents] => [b.lohnart === NUTZUNGSENTGELT ? sachkonto : (zuschusskonto(b, kontenrahmen) ?? k[nettokonto(b, a)]), b.betrag]),
    [VERTRAG_KONTEN[kontenrahmen].altersversorgung, vorsorge - foerderbetrag],
    [k.einbehalt, -vorsorge],
    [k.verbLohn, -a.auszahlung],
    [k.verbLohnsteuer, foerderbetrag - (a.lohnsteuer + a.soli + a.kirchensteuer + pauschal)],
    [k.verbSv, -(a.svArbeitnehmer + a.svArbeitgeber)],
  ];
  const summen = new Map<string, Cents>();
  for (const [konto, wert] of bewegungen) summen.set(konto, (summen.get(konto) ?? 0) + wert);
  const lines = [...summen].filter(([, wert]) => wert !== 0).map(([konto, wert]) => (wert > 0 ? soll(konto, wert) : haben(konto, -wert)));
  return { ok: true, lines: [...lines, ...sachbezugErloes(sb, umsatz, kontenrahmen)] };
}

/** Gegenbuchung beim Storno einer Abrechnung: dieselben Zeilen, Soll und Haben getauscht, mit Steuerschlüssel (#3052) */
export function lohnStornoBuchung(lines: readonly PostingLine[]): PostingLine[] {
  return lines.map(({ debit, credit, basis, ...l }) => ({ ...l, debit: credit, credit: debit, ...(basis != null ? { basis: -basis } : {}) }));
}
