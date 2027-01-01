import { type Cents, KUNDENLINK_PLATZHALTER, type MailLanguage } from "@haben/core";
import { type Buyer, invoiceKindTitle, texts } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { today } from "../../../today.ts";
import { mitKundenlink, vorschlagMitKundenlink } from "../../kundenlinks/index.ts";
import { copyAddress, MailError, mitSignatur, send } from "../../mail/index.ts";
import { ansprechpartnerSnapshot } from "../../stammdaten/index.ts";
import { attachmentsForMail, listDraftAttachments } from "../attachments.ts";
import { angebotsangaben, rechnungsangaben } from "../belegangaben.ts";
import { invoiceTotalsById } from "../invoice-taxes.ts";
import { cancellationsAndReplacements } from "../delivery-notes-list.ts";
import { deliveryNoteFile } from "../delivery-notes-read.ts";
import { invoiceDraftPdf, quoteDraftPdf } from "../draft-pdf.ts";
import { nachfolgeKaeufer } from "../beleg-kaeufer.ts";
import { buyerFrom } from "../invoice-document.ts";
import { mitFestschreibdatum } from "../invoice-finalize-columns.ts";
import { getInvoice } from "../invoices.ts";
import { blindCopy, type InvoiceMail, invoiceMailSchema, pflichtangaben, signaturVorschau } from "../invoice-mail.ts";
import { adresseVomBeleg, ansprechpartnerEmailOf, empfaengerMitQuelle } from "../mail-empfaenger.ts";
import { belegVersand, mailChoices, markenAbsender } from "../mail-vorlagen.ts";
import { quoteValues } from "../mail-werte.ts";
import { loadOrderConfirmationPdf } from "./bestaetigung-datei.ts";
import { listQuoteAttachments, quoteAttachmentsForMail } from "../quote-attachments.ts";
import { getQuote } from "../quotes-read.ts";
import { mailNamen } from "./mail-namen.ts";
import { mitDateien } from "./versand-dateien.ts";

/*
 * Auftragsbestätigung und Lieferschein per E-Mail, dazu der Entwurf einer Rechnung oder eines Angebots vorab zur Durchsicht: mit dem
 * Vermerk „ENTWURF“, ohne XML, und der Beleg bleibt Entwurf.
 */

export type BelegMailArt = "bestaetigung" | "lieferschein" | "rechnungsentwurf" | "angebotsentwurf";
type Anhangszeile = { id: string; filename: string; size: number };

interface Sendbar {
  kind: "bestaetigung" | "lieferschein" | "entwurf";
  language: MailLanguage;
  contactId: string | null;
  buyer: Buyer;
  /** Woraus belegVersand das Markenprofil liest */
  marke: Parameters<typeof belegVersand>[0];
  werte: Record<string, string>;
  /** Mit Kundenlink nur, was festgeschrieben ist */
  link: "auftragsbestaetigung" | "lieferschein" | null;
  datei: () => Promise<{ pdf: Uint8Array; filename: string } | null>;
  /** Anhänge am Entwurf */
  anhaenge?: { liste: Anhangszeile[]; laden: typeof attachmentsForMail };
}

const FEHLT = "Diesen Beleg gibt es nicht mehr oder er hat sich geändert. Lade die Seite neu.";
const zeilen = (liste: Anhangszeile[]) => liste.map(({ id, filename, size }) => ({ id, filename, size }));

async function bestaetigung(id: string): Promise<Sendbar> {
  const t = schema.orderConfirmations;
  const [row] = await db.select({ number: t.number, issueDate: t.issueDate, contactId: t.contactId, document: t.document }).from(t).where(eq(t.id, id));
  if (!row) throw new MailError(FEHLT);
  const { buyer, seller, title, totals, currency, language = "de" } = row.document;
  const w = texts(language, currency);
  return {
    kind: "bestaetigung",
    ...{ language, contactId: row.contactId, buyer, marke: { seller } },
    werte: { art: title ?? w.confirmation, nummer: row.number, datum: w.date(row.issueDate), betrag: w.money(totals.gross) },
    link: "auftragsbestaetigung",
    datei: () => loadOrderConfirmationPdf(id),
  };
}

async function lieferschein(id: string): Promise<Sendbar> {
  const t = schema.deliveryNotes;
  const [row] = await db.select({ number: t.number, issueDate: t.issueDate, contactId: t.contactId, document: t.document }).from(t).where(eq(t.id, id));
  if (!row) throw new MailError(FEHLT);
  const { cancelled, replacedBy } = await cancellationsAndReplacements([id]);
  if (cancelled(id) || replacedBy(id)) throw new MailError("Der Lieferschein ist storniert oder ersetzt und geht nicht mehr hinaus.");
  const { buyer, seller, title, deliveryDate, language = "de" } = row.document;
  const w = texts(language);
  return {
    kind: "lieferschein",
    ...{ language, contactId: row.contactId, buyer, marke: { seller } },
    werte: { art: title ?? w.deliveryNote, nummer: row.number, datum: w.date(row.issueDate), lieferdatum: w.date(deliveryDate) },
    link: "lieferschein",
    datei: () => deliveryNoteFile(id),
  };
}

async function rechnungsentwurf(id: string): Promise<Sendbar> {
  const data = await getInvoice(id);
  if (data?.invoice.status !== "draft") throw new MailError(FEHLT);
  const { invoice, contact, corrects } = data;
  const { kaeufer } = await nachfolgeKaeufer(invoice);
  const buyer = kaeufer ?? (contact ? buyerFrom(contact, await ansprechpartnerSnapshot(db, invoice.contactPersonId)) : corrects?.buyer);
  if (!buyer) throw new MailError("Wähle zuerst den Kunden und speichere den Entwurf.");
  const { language, currency } = invoice;
  const w = texts(language, currency);
  const brutto: Cents = (await invoiceTotalsById([id])).get(id)?.gross ?? 0;
  const datum = w.date(mitFestschreibdatum(invoice, today(), null).issueDate);
  return {
    kind: "entwurf",
    ...{ language, contactId: invoice.contactId, buyer, marke: invoice },
    werte: { art: (await rechnungsangaben(db, id)).title || invoiceKindTitle(w, invoice), datum, betrag: w.money(brutto) },
    link: null,
    datei: () => invoiceDraftPdf(id),
    anhaenge: { liste: zeilen(await listDraftAttachments(id)), laden: attachmentsForMail },
  };
}

async function angebotsentwurf(id: string): Promise<Sendbar> {
  const data = await getQuote(id);
  if (data?.quote.status !== "draft") throw new MailError(FEHLT);
  if (!data.contact) throw new MailError("Wähle zuerst den Kunden und speichere den Entwurf.");
  const { quote } = data;
  const buyer = buyerFrom(data.contact, await ansprechpartnerSnapshot(db, quote.contactPersonId));
  const { art, datum, betrag } = quoteValues({ ...quote, buyer, title: (await angebotsangaben(db, id)).title });
  return {
    kind: "entwurf",
    ...{ language: quote.language, contactId: quote.contactId, buyer, marke: quote },
    werte: { art, datum, betrag },
    link: null,
    datei: () => quoteDraftPdf(id),
    anhaenge: { liste: zeilen(await listQuoteAttachments(id)), laden: quoteAttachmentsForMail },
  };
}

const LADEN: Record<BelegMailArt, (id: string) => Promise<Sendbar>> = { bestaetigung, lieferschein, rechnungsentwurf, angebotsentwurf };
export const ladeBelegMail = (art: BelegMailArt, id: string) => LADEN[art](id);

/** Nie das Postfach für E-Rechnungen: Dort liest niemand einen Entwurf oder Lieferschein */
async function empfaenger({ buyer, contactId }: Sendbar) {
  // Korrektur oder Ersatz einer Rechnung hinter einem Sammelkontakt (#4486): nur die Adresse des Empfängers
  if (buyer.empfaenger && buyer.empfaenger.name === buyer.name) {
    const to = adresseVomBeleg(buyer);
    return { to, quelle: to ? "vom Beleg" : "" };
  }
  const person = ansprechpartnerEmailOf(buyer);
  return person ? { to: person, quelle: "vom Ansprechpartner am Beleg" } : empfaengerMitQuelle({ buyer, contactId }, "angebot");
}

/** Vorschlag für das Formular */
export async function belegMailDraft(art: BelegMailArt, id: string, senderName = "") {
  const beleg = await ladeBelegMail(art, id);
  const versand = await belegVersand(beleg.marke);
  const werte = { ...beleg.werte, ...mailNamen(beleg.buyer, beleg.language) };
  const vorschlaege = mailChoices(versand, beleg.kind, beleg.language, werte, senderName);
  const templates = beleg.link ? await vorschlagMitKundenlink(vorschlaege, "rechnung", beleg.language) : vorschlaege;
  const ziel = await empfaenger(beleg);
  return {
    to: ziel.to,
    empfaengerQuelle: ziel.quelle,
    subject: templates[0]!.subject,
    body: templates[0]!.body,
    templates,
    ...signaturVorschau(versand, beleg.language),
    attachments: [(await beleg.datei())!.filename],
    extraAttachments: beleg.anhaenge?.liste ?? [],
    absender: markenAbsender(versand),
    configured: Boolean(versand.settings),
    copyPossible: copyAddress(versand.settings) !== "",
  };
}

export async function sendBelegMail(actor: string, art: BelegMailArt, id: string, input: InvoiceMail) {
  const mail = invoiceMailSchema.parse(input);
  const beleg = await ladeBelegMail(art, id);
  const { settings, company, marke, signatur } = await belegVersand(beleg.marke);
  if (!settings) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet (Einstellungen › E-Mail-Versand).");
  const datei = await beleg.datei();
  if (!datei) throw new MailError(FEHLT);
  const eigene = [
    { filename: datei.filename, content: Buffer.from(datei.pdf), contentType: "application/pdf" },
    ...((await beleg.anhaenge?.laden(id, mail.attachmentIds)) ?? []),
  ];
  const attachments = await mitDateien(beleg, mail, eigene);
  const bezug = { bestaetigung: { auftragsbestaetigungId: id }, lieferschein: { lieferscheinId: id }, entwurf: { entwurfId: id } }[beleg.kind];
  const senden = ({ subject, body }: { subject: string; body: string }) =>
    send(actor, {
      kind: beleg.kind,
      to: mail.to,
      ...blindCopy(mail, settings),
      ...(marke ? { absender: marke } : {}),
      subject,
      ...mitSignatur(body, signatur, pflichtangaben(company, beleg.language)),
      attachments,
      ...bezug,
    });
  // Ein Entwurf hat noch keinen Link ins Kundenportal
  if (!beleg.link) return senden({ subject: mail.subject, body: mail.body.replaceAll(KUNDENLINK_PLATZHALTER, "") });
  return mitKundenlink(actor, { kind: beleg.link, id }, mail, senden);
}
