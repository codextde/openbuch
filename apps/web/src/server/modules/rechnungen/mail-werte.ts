import {
  datumDeutsch,
  DUNNING_LEVELS,
  type DunningLevel,
  formatEuro,
  formatPercent,
  type MAIL_PLACEHOLDERS,
  type Rate,
  skontoFristen,
  type Cents,
  zahlungslinkAdresse,
  recurrenceParts,
} from "@haben/core";
import { invoiceKindTitle, type Language, type NumberedConfirmationDocument, texts } from "@haben/dokumente";
import type { schema } from "../../db/index.ts";
import { kaeuferLautBeleg } from "./sammelkontakt-empfaenger.ts";
import type { Rechnungsangaben } from "./belegangaben.ts";
import { invoiceTitle } from "./invoice-document.ts";
import { invoiceDocumentTotals } from "./invoice-taxes.ts";
import { mailNamen } from "./openbuch/mail-namen.ts";

/** Werte der Platzhalter in den E-Mail-Vorlagen von Rechnung, Mahnung, Angebot, Auftragsbestätigung, Übersicht und Ratenzahlung, für den Versand (invoice-mail.ts,
 * order-confirmation-mail.ts, offene-rechnungen-mail.ts, ratenzahlung-mail.ts) */

/** Gesamtbetrag in der Währung der Rechnung, wie auf dem PDF */
export async function documentGross(invoice: typeof schema.invoices.$inferSelect): Promise<Cents> {
  return invoice.currency === "EUR" ? invoice.gross : (await invoiceDocumentTotals(invoice.id)).gross;
}

/** Skontostufen der Rechnung für {zahlbar}: Frist und Satz, ohne Betrag */
function skontoTerms(invoice: Pick<Rechnungskopf, "kind" | "skonto" | "issueDate" | "gross">) {
  return invoice.kind === "rechnung" ? skontoFristen(invoice.skonto, invoice.issueDate, invoice.gross) : [];
}

/** Werte aus dem Beleg. Firma, Marke und Absender ergänzt mailChoices für alle Vorlagen, {kundenlink} setzt erst der Versand ein. */
type MailValues<G extends keyof typeof MAIL_PLACEHOLDERS> = Record<
  Exclude<keyof (typeof MAIL_PLACEHOLDERS)[G], "firma" | "marke" | "absender" | "kundenlink">,
  string
>;

/** Was die Platzhalter von der Rechnung brauchen; die Vorschau einer wiederkehrenden hat noch keine gespeicherte */
export type Rechnungskopf = Pick<
  typeof schema.invoices.$inferSelect,
  | "kind"
  | "variant"
  | "documentType"
  | "number"
  | "issueDate"
  | "dueDate"
  | "gross"
  | "currency"
  | "language"
  | "skonto"
  | "paymentMethod"
  | "factoring"
  | "buyer"
> &
  Partial<Pick<typeof schema.invoices.$inferSelect, "format" | "taxTreatment" | "externalSource" | "lexofficeVoucherId">> & { title?: string | null };

/** Wen die Mail zur Rechnung nennt: auch den Empfänger hinter einem Sammelkontakt (#4486), wenn der Beleg es tut; Vorlagen und Mahnschritte kennen keinen */
function genannterKaeufer({ format, taxTreatment, externalSource = null, lexofficeVoucherId = null, ...kopf }: Rechnungskopf) {
  return (format && taxTreatment && kaeuferLautBeleg({ ...kopf, format, taxTreatment, externalSource, lexofficeVoucherId })) || kopf.buyer;
}

/** `gross` in der Währung der Rechnung (documentGross), `linkVorlage` ist der Zahlungslink aus den Firmendaten (#1912) */
export function invoiceValues(
  invoice: Rechnungskopf,
  gross: Cents,
  linkVorlage: string,
  language = invoice.language,
  /** Sicherheitseinbehalt: Bis zur Fälligkeit zahlt der Kunde nur den Rest */
  { retentionAmount, retentionDue }: Partial<Pick<Rechnungsangaben, "retentionAmount" | "retentionDue">> = {},
): MailValues<"rechnung"> {
  const einbehalt = retentionAmount && retentionDue ? { amount: retentionAmount, dueDate: retentionDue } : null;
  const { money } = texts(invoice.language, invoice.currency);
  const betrag = money(gross);
  const skonto = skontoTerms(invoice);
  // #2635: Lastschriften und bereits bezahlte Rechnungen dürfen keine weitere Zahlung anfordern.
  const zahlbar = invoice.kind === "rechnung" && invoice.gross > 0 && invoice.paymentMethod === "ueberweisung";
  // Wie auf dem Blatt (invoicePaymentLink in packages/dokumente): bei Abtretung zahlte der Kunde sonst an den Verkäufer
  const jetzt = gross - (einbehalt?.amount ?? 0);
  const erstSpaeter = einbehalt !== null && jetzt === 0;
  const zahlungslink = (zahlbar && !invoice.factoring && !erstSpaeter && linkAdresse(linkVorlage, invoice, jetzt)) || "";
  if (language === "en") {
    const t = texts("en");
    const discounts = skonto.map((s) => ` or by ${t.date(s.until)} less ${t.percent(s.percent)} cash discount`).join("");
    return {
      art: invoice.title || invoiceKindTitle(t, invoice),
      nummer: invoice.number ?? "",
      datum: t.date(invoice.issueDate),
      betrag,
      faellig: t.date(invoice.dueDate),
      zahlbar: erstSpaeter
        ? `, due as security retention on ${t.date(einbehalt.dueDate)}`
        : zahlbar
          ? `, ${einbehalt ? `of which ${money(jetzt)} is ` : ""}payable by ${t.date(invoice.dueDate)}${discounts ? ` without deduction${discounts}` : ""}`
          : "",
      zahlungslink,
      ...mailNamen(genannterKaeufer(invoice), language),
    };
  }
  return {
    art: invoice.title || invoiceTitle(invoice),
    nummer: invoice.number ?? "",
    datum: datumDeutsch(invoice.issueDate),
    betrag,
    faellig: datumDeutsch(invoice.dueDate),
    zahlbar: erstSpaeter
      ? `, als Sicherheitseinbehalt fällig am ${datumDeutsch(einbehalt.dueDate)}`
      : zahlbar
        ? `, ${einbehalt ? `davon ${money(jetzt)} ` : ""}zahlbar bis zum ${datumDeutsch(invoice.dueDate)}${skonto.length > 0 ? ` ohne Abzug${germanDiscounts(skonto)}` : ""}`
        : "",
    zahlungslink,
    ...mailNamen(genannterKaeufer(invoice), language),
  };
}

const linkAdresse = (vorlage: string, invoice: Pick<Rechnungskopf, "number" | "currency">, betrag: Cents) =>
  zahlungslinkAdresse(vorlage, { betrag, nummer: invoice.number ?? "", waehrung: invoice.currency });

function germanDiscounts(skonto: ReturnType<typeof skontoTerms>): string {
  return skonto.map((s) => ` oder bis zum ${datumDeutsch(s.until)} abzüglich ${formatPercent(s.percent)} Skonto`).join("");
}

/**
 * Mahnungen sind deutsch (auch das PDF), also auch Datum und Art in der Mail, selbst bei einer englischen Rechnung.
 * `faellig` ist bei einer Ratenzahlung (#4065) der Termin der ersten gemahnten Rate (gemahnteFaelligkeit)
 */
export function dunningValues(
  dunning: Pick<typeof schema.dunnings.$inferSelect, "level" | "total" | "dueDate">,
  invoice: Rechnungskopf,
  linkVorlage: string,
  faellig = invoice.dueDate,
): MailValues<"mahnung"> {
  return {
    ...invoiceValues({ ...invoice, dueDate: faellig }, dunning.total, "", "de"),
    ...mailNamen(invoice.buyer, "de"),
    // Wie auf dem Blatt der Mahnung unabhängig von der Zahlungsart: Auch eine geplatzte Lastschrift soll der Kunde jetzt selbst zahlen
    zahlungslink: linkAdresse(linkVorlage, invoice, dunning.total) ?? "",
    stufe: DUNNING_LEVELS[dunning.level as DunningLevel].label,
    betrag: formatEuro(dunning.total),
    frist: datumDeutsch(dunning.dueDate),
  };
}

const intervall = (recurrence: string, t: ReturnType<typeof texts>) => {
  const { weeks, months } = recurrenceParts(recurrence);
  return t.recurring.interval(weeks, months);
};

export function quoteValues(quote: typeof schema.quotes.$inferSelect & { title?: string | null }): MailValues<"angebot"> {
  const t = texts(quote.language, quote.currency);
  const date = quote.language === "en" ? t.date : datumDeutsch;
  return {
    art: quote.title || t.titles.angebot,
    nummer: quote.number ?? "",
    datum: date(quote.issueDate),
    gueltig: date(quote.validUntil),
    // In der Währung des Angebots, wie auf dem PDF (#2063); gross steht schon darin
    // Nur laufende Positionen (#4218): statt „0,00 €“ deren Bezeichnung mit Intervall
    betrag: quote.gross === 0 && quote.recurrence ? t.recurring.title(intervall(quote.recurrence, t)) : t.money(quote.gross),
    ...mailNamen(quote.buyer, quote.language),
  };
}

/**
 * Auftragsbestätigung (#4386) wie auf ihrem PDF: festgeschrieben mit eigener Nummer, auf Abruf mit der des Angebots und dem Tag der
 * Annahme. Ohne Angebot bleiben dessen Nummer und Datum leer
 */
export function bestaetigungValues(
  doc: Pick<NumberedConfirmationDocument, "number" | "issueDate" | "quoteReference" | "title" | "buyer" | "totals" | "language" | "currency">,
): MailValues<"auftragsbestaetigung"> {
  const t = texts(doc.language, doc.currency);
  return {
    art: doc.title ?? t.confirmation,
    nummer: doc.number,
    datum: t.date(doc.issueDate),
    betrag: t.money(doc.totals.gross),
    angebotsnummer: doc.quoteReference?.number ?? "",
    angebotsdatum: doc.quoteReference ? t.date(doc.quoteReference.issueDate) : "",
    ...mailNamen(doc.buyer, doc.language ?? "de"),
  };
}

/**
 * Übersicht offener Rechnungen (#4060): bei mehreren Währungen je ein Betrag, nie zusammengerechnet. Übersteigen Korrekturen die
 * offenen Rechnungen einer Währung, schuldet der Kunde darin nichts; das Guthaben steht im Blatt.
 */
export function uebersichtValues(uebersicht: {
  heute: string;
  language: Language;
  /** mailNamen: Name, Anrede, Vor- und Nachname */
  namen: Pick<MailValues<"uebersicht">, "kunde" | "anrede" | "vorname" | "nachname">;
  rechnungen: readonly { kind: string; open: Cents }[];
  summen: readonly { waehrung: string; offen: Cents }[];
}): MailValues<"uebersicht"> {
  const { language, summen, rechnungen } = uebersicht;
  const geschuldet = summen.filter((s) => s.offen > 0);
  const betraege = (geschuldet.length > 0 ? geschuldet : [{ waehrung: summen[0]?.waehrung ?? "EUR", offen: 0 }]).map((s) =>
    texts(language, s.waehrung).money(s.offen),
  );
  return {
    datum: texts(language).date(uebersicht.heute),
    betrag: new Intl.ListFormat(language === "en" ? "en-GB" : "de").format(betraege),
    anzahl: String(rechnungen.filter((r) => r.kind === "rechnung" && r.open > 0).length),
    ...uebersicht.namen,
  };
}

/** Vereinbarung über Ratenzahlung (#4065) in der Sprache der Rechnung, wie das Schreiben */
export function ratenzahlungValues(raten: readonly Rate[], invoice: typeof schema.invoices.$inferSelect): MailValues<"ratenzahlung"> {
  const t = texts(invoice.language);
  const { art, nummer, datum } = invoiceValues(invoice, 0, "");
  return {
    ...{ art, nummer, datum },
    ...mailNamen(invoice.buyer, invoice.language),
    betrag: t.money(raten.reduce((s, r) => s + r.amount, 0)),
    anzahl: String(raten.length),
    termin: t.date(raten[0]!.dueDate),
  };
}
