import { anredeText, type Cents, type OffenerVorgang } from "@haben/core";
import { authorData, recipientLines, senderLine } from "./anschrift.ts";
import { companyFilename } from "./dateiname.ts";
import { festesErsetzt } from "./ersatzzeichen.ts";
import { texts, type Language } from "./i18n.ts";
import { footerData, renderBlattPdf, showsCustomerNumber, templateLabels } from "./pdf.ts";
import type { Buyer, Letterhead, Seller } from "./types.ts";

/*
 * Konto eines Kunden oder Lieferanten im Briefbogen (docs/kontakte.md): der Auszug eines Zeitraums mit laufendem Saldo und die
 * Saldenbestätigung, mit der man den Saldo zu einem Stichtag vom Geschäftspartner bestätigen lässt. Beides sind Auskünfte:
 * ohne Belegnummer, ohne Umsatzsteuer und ohne Zahlungsaufforderung.
 */

export type KontoSeite = "kunde" | "lieferant";

interface Blatt extends Letterhead {
  /** Tag des Blatts (ISO) */
  date: string;
  language: Language;
  seite: KontoSeite;
  seller: Seller;
  buyer: Buyer;
}

/** Beträge aus unserer Sicht: Soll positiv, Haben negativ */
export interface KontoauszugDocument extends Blatt {
  von: string;
  bis: string;
  anfang: Cents;
  zeilen: { datum: string; text: string; beleg: string; betrag: Cents; saldo: Cents }[];
  soll: Cents;
  haben: Cents;
  ende: Cents;
}

export interface SaldenbestaetigungDocument extends Blatt {
  stichtag: string;
  saldo: Cents;
  offen: Omit<OffenerVorgang, "vorgang">[];
}

const LABELS = {
  de: {
    titel: { kunde: "Kundenkonto", lieferant: "Lieferantenkonto" },
    datei: { kunde: "Kundenkonto", lieferant: "Lieferantenkonto" },
    zeitraum: (von: string, bis: string) => `${von} bis ${bis}`,
    zeitraumLabel: "Zeitraum",
    spalten: ["Datum", "Vorgang", "Soll", "Haben", "Saldo"],
    anfang: (tag: string) => `Saldo zu Beginn des ${tag}`,
    ende: (tag: string) => `Saldo am ${tag}`,
    summen: "Summe der Bewegungen",
    erklaerung: "Im Soll steht, was zu unseren Gunsten ist, im Haben, was zu Ihren Gunsten ist. Ein Saldo mit Minus ist ein Guthaben für Sie.",
    auskunft: "Dieser Auszug ist eine Auskunft. Er ersetzt keine Rechnung und ist keine Mahnung.",
    bestaetigung: "Saldenbestätigung",
    bestaetigungDatei: "Saldenbestaetigung",
    stichtag: "Stichtag",
    anrede: "Guten Tag,",
    bitte: (tag: string) => `wir stimmen unsere Bücher ab und möchten sicher sein, dass wir vom selben Stand ausgehen. Bei uns steht Ihr Konto zum ${tag} so:`,
    fuerUns: "Saldo zu unseren Gunsten",
    fuerSie: "Saldo zu Ihren Gunsten",
    ausgeglichen: "Saldo, das Konto ist ausgeglichen",
    offenSpalten: ["Beleg", "Datum", "Betrag", "Offen"],
    zusammensetzung: "Der Saldo setzt sich aus diesen Vorgängen zusammen:",
    ruecksendung:
      "Bitte vergleichen Sie den Saldo mit Ihren Büchern und schicken Sie uns das Blatt ausgefüllt zurück, auch als Scan per E-Mail. Weicht Ihr Stand ab, legen Sie bitte einen Auszug Ihres Kontos bei.",
    keineRechnung: "Dieses Schreiben dient nur der Abstimmung. Es ist keine Rechnung und keine Zahlungsaufforderung.",
    gruss: "Mit freundlichen Grüßen",
    antwort: "Ihre Antwort",
    stimmt: (tag: string) => `Der Saldo zum ${tag} stimmt mit unseren Büchern überein.`,
    andere: (tag: string) => `In unseren Büchern steht zum ${tag} ein anderer Saldo:`,
    grund: "Grund der Abweichung:",
    ort: "Ort, Datum",
    unterschrift: (name: string) => `Stempel und Unterschrift, ${name}`,
  },
  en: {
    titel: { kunde: "Customer account", lieferant: "Supplier account" },
    datei: { kunde: "Customer-account", lieferant: "Supplier-account" },
    zeitraum: (von: string, bis: string) => `${von} to ${bis}`,
    zeitraumLabel: "Period",
    spalten: ["Date", "Transaction", "Debit", "Credit", "Balance"],
    anfang: (tag: string) => `Balance at the start of ${tag}`,
    ende: (tag: string) => `Balance on ${tag}`,
    summen: "Total transactions",
    erklaerung: "Debits are in our favour, credits are in yours. A negative balance is a credit balance for you.",
    auskunft: "This statement is for information only. It does not replace any invoice and is not a payment reminder.",
    bestaetigung: "Balance confirmation",
    bestaetigungDatei: "Balance-confirmation",
    stichtag: "Cut-off date",
    anrede: "Dear Sir or Madam,",
    bitte: (tag: string) =>
      `we are reconciling our books and would like to make sure that our records agree. This is how your account stands with us on ${tag}:`,
    fuerUns: "Balance in our favour",
    fuerSie: "Balance in your favour",
    ausgeglichen: "Balance, the account is settled",
    offenSpalten: ["Document", "Date", "Amount", "Open"],
    zusammensetzung: "The balance is made up of these items:",
    ruecksendung:
      "Please compare the balance with your books and return this sheet completed, a scan by e-mail is fine. If your records differ, please enclose a statement of your account.",
    keineRechnung: "This letter is for reconciliation only. It is neither an invoice nor a request for payment.",
    gruss: "Kind regards",
    antwort: "Your reply",
    stimmt: (tag: string) => `The balance on ${tag} agrees with our books.`,
    andere: (tag: string) => `Our books show a different balance on ${tag}:`,
    grund: "Reason for the difference:",
    ort: "Place, date",
    unterschrift: (name: string) => `Stamp and signature, ${name}`,
  },
} as const;

type Spalte = { label: string; art: "text" | "breit" | "zahl" };
type Zeile = { zellen: string[]; stark: boolean };

/** Was beide Blätter gemeinsam haben: Anschrift, Infoblock und Fußzeile */
function blattdaten(doc: Blatt, titel: string, bezug: string, angabe: { label: string; value: string }) {
  const { language, seller, buyer } = doc;
  const t = texts(language);
  return {
    docTitle: `${titel} – ${buyer.name}`,
    ...authorData(seller),
    lang: language,
    title: titel,
    reference: bezug,
    senderLine: senderLine(seller),
    recipient: recipientLines(buyer, seller.land, t),
    meta: [
      { label: t.date_, value: t.date(doc.date) },
      ...(showsCustomerNumber(doc) && doc.seite === "kunde" ? [{ label: t.customerNumber, value: buyer.kundennummer! }] : []),
      angabe,
    ],
    labels: templateLabels(t),
    ...footerData(seller, t, doc),
  };
}

const spalten = (labels: readonly string[], arten: readonly Spalte["art"][]): Spalte[] => labels.map((label, i) => ({ label, art: arten[i]! }));

/** Druckfertige Texte des Auszugs für templates/kontokorrent.typ */
export function kontoauszugPdfData(auszug: KontoauszugDocument) {
  const doc = festesErsetzt(auszug, ["zeilen"]);
  const l = LABELS[doc.language];
  const t = texts(doc.language);
  const [von, bis] = [t.date(doc.von), t.date(doc.bis)];
  const rows: Zeile[] = [
    { zellen: ["", l.anfang(von), "", "", t.money(doc.anfang)], stark: true },
    ...doc.zeilen.map((z) => ({
      zellen: [t.date(z.datum), `${z.text} ${z.beleg}`.trim(), z.betrag > 0 ? t.money(z.betrag) : "", z.betrag < 0 ? t.money(-z.betrag) : "", t.money(z.saldo)],
      stark: false,
    })),
    { zellen: ["", l.summen, t.money(doc.soll), t.money(doc.haben), ""], stark: false },
    { zellen: ["", l.ende(bis), "", "", t.money(doc.ende)], stark: true },
  ];
  return {
    ...blattdaten(doc, l.titel[doc.seite], l.zeitraum(von, bis), { label: l.zeitraumLabel, value: l.zeitraum(von, bis) }),
    salutation: null,
    intro: null,
    betrag: null,
    tabellentext: null,
    columns: spalten(l.spalten, ["text", "breit", "zahl", "zahl", "zahl"]),
    rows,
    notes: [l.erklaerung, l.auskunft],
    greeting: null,
    antwort: null,
  };
}

/** Druckfertige Texte der Saldenbestätigung für templates/kontokorrent.typ */
export function saldenbestaetigungPdfData(bestaetigung: SaldenbestaetigungDocument) {
  const doc = festesErsetzt(bestaetigung, ["offen"]);
  const l = LABELS[doc.language];
  const t = texts(doc.language);
  const { buyer, saldo } = doc;
  const tag = t.date(doc.stichtag);
  const anrede = anredeText(buyer, doc.language);
  return {
    ...blattdaten(doc, l.bestaetigung, tag, { label: l.stichtag, value: tag }),
    salutation: anrede ? `${anrede.replace(/,$/, "")},` : l.anrede,
    intro: l.bitte(tag),
    betrag: { label: saldo > 0 ? l.fuerUns : saldo < 0 ? l.fuerSie : l.ausgeglichen, value: t.money(Math.abs(saldo)) },
    tabellentext: doc.offen.length > 0 ? l.zusammensetzung : null,
    columns: spalten(l.offenSpalten, ["breit", "text", "zahl", "zahl"]),
    rows: doc.offen.map((o): Zeile => ({ zellen: [o.beleg, t.date(o.datum), t.money(o.betrag), t.money(o.offen)], stark: false })),
    notes: [l.ruecksendung, l.keineRechnung],
    greeting: `${l.gruss}\n${doc.seller.name}`,
    antwort: { titel: l.antwort, stimmt: l.stimmt(tag), andere: l.andere(tag), grund: l.grund, ort: l.ort, unterschrift: l.unterschrift(buyer.name) },
  };
}

export const buildKontoauszugPdf = (doc: KontoauszugDocument): Promise<Uint8Array> =>
  renderBlattPdf("kontokorrent.typ", kontoauszugPdfData(doc), doc.date, LABELS.de.titel[doc.seite], doc);

export const buildSaldenbestaetigungPdf = (doc: SaldenbestaetigungDocument): Promise<Uint8Array> =>
  renderBlattPdf("kontokorrent.typ", saldenbestaetigungPdfData(doc), doc.date, LABELS.de.bestaetigung, doc);

/** Dateiname in der Sprache des Kontakts mit seinem Namen, etwa „Saldenbestaetigung-2026-12-31-Muster-GmbH.pdf“ */
export function kontoDateiname(
  art: "auszug" | "saldenbestaetigung",
  { language, seite, buyer }: Pick<Blatt, "language" | "seite" | "buyer">,
  zeitraum: string,
  endung: "pdf" | "csv",
) {
  const l = LABELS[language];
  return companyFilename(`${art === "auszug" ? l.datei[seite] : l.bestaetigungDatei}-${zeitraum}`, buyer.name, endung);
}
