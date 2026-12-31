import { DUNNING_LEVELS, type DunningLevel, einbehaltTeile, ratenStand, skontoZahlfristen } from "@haben/core";
import { invoiceFilename, invoiceKindTitle, type Buyer, type Language, type Seller, texts } from "@haben/dokumente";
import { eq, sql } from "drizzle-orm";
import type { PortalBeleg, PortalDatei, PortalStatus } from "../../../lib/kundenportal.ts";
import { db, schema } from "../../db/index.ts";
import { rechnungsspalten } from "../../db/openbuch/belegangaben.ts";
import { generatedPdf, invoiceXml } from "../../erzeugtes-pdf.ts";
import { today } from "../../today.ts";
import { genannterKaeufer, type LinkBeleg } from "../kundenlinks/index.ts";
import { rechnungsstand, type Rechnungsstand } from "../online-zahlung/index.ts";
import {
  angebotsangaben,
  deliveryNoteFile,
  documentGross,
  getQuote,
  listDraftAttachments,
  listQuoteAttachments,
  loadDunningPdf,
  loadInvoiceAttachment,
  loadOrderConfirmationPdf,
  loadQuoteAttachment,
  loadQuotePdf,
  orderCalculation,
  planAus,
  quoteStatus,
} from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";

/* Der Beleg hinter einem Link: was die Seite zeigt und welche Dateien dazugehören. Interne Angaben gehen nicht mit. */

export interface Datei {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
}

/** Datei mit dem Weg zu ihrem Inhalt; geladen wird erst beim Abruf */
type Quelle = PortalDatei & { laden: () => Promise<Datei | null> };

export interface GeladenerBeleg {
  ansicht: PortalBeleg;
  seller: Seller | null;
  buyer: Buyer | null;
  contactId: string | null;
  /** Rechnung hinter dem Beleg, die der Kunde bezahlen kann */
  rechnungId?: string;
  dateien: Quelle[];
}

const pdfQuelle = (name: string, laden: () => Promise<{ pdf: Uint8Array; filename: string } | null>): Quelle => ({
  key: "pdf",
  name,
  art: "pdf",
  size: null,
  laden: async () => {
    const datei = await laden();
    return datei && { bytes: datei.pdf, filename: datei.filename, mimeType: "application/pdf" };
  },
});

const anhang = (
  a: { id: string; filename: string; size: number },
  laden: (id: string) => Promise<{ filename: string; mimeType: string; bytes: Buffer } | null>,
): Quelle => ({
  key: `anhang-${a.id}`,
  name: a.filename,
  art: "anhang",
  size: a.size,
  laden: () => laden(a.id),
});

async function angebot(id: string): Promise<GeladenerBeleg | null> {
  const data = await getQuote(id);
  if (data?.quote.status !== "final" || !data.quote.number) return null;
  const { quote, lines, choices } = data;
  const titel = (await angebotsangaben(db, id)).title ?? texts(quote.language).titles.angebot;
  const listStatus = quoteStatus(quote, today());
  const status = (listStatus === "abgerechnet" ? "angenommen" : listStatus) as PortalStatus;
  return {
    ansicht: {
      art: "angebot",
      titel,
      nummer: quote.number!,
      datum: quote.issueDate,
      sprache: quote.language,
      waehrung: quote.currency,
      status,
      betrag: status === "angenommen" && choices.length > 0 ? orderCalculation(quote, lines, choices).totals.gross : quote.gross,
      offen: null,
      frist: quote.validUntil,
      skonto: [],
      kunde: quote.buyer?.name ?? "",
    },
    seller: quote.seller,
    buyer: quote.buyer,
    contactId: quote.contactId,
    dateien: [pdfQuelle(`${titel} ${quote.number}`, () => loadQuotePdf(id)), ...(await listQuoteAttachments(id)).map((a) => anhang(a, loadQuoteAttachment))],
  };
}

const RECHNUNG_STATUS: Partial<Record<Rechnungsstand["listStatus"], PortalStatus>> = {
  offen: "offen",
  teilbezahlt: "teilbezahlt",
  ueberfaellig: "ueberfaellig",
  bezahlt: "bezahlt",
  storniert: "storniert",
};

/** `anSchuldner` wie in kundenlinks/beleg.ts: Eine Mahnung nennt am Sammelkontakt ihn, nicht den Empfänger der Rechnung */
async function rechnung(id: string, anSchuldner = false): Promise<GeladenerBeleg | null> {
  const [row] = await db.select(rechnungsspalten).from(schema.invoices).where(eq(schema.invoices.id, id));
  if (row?.status !== "final" || !row.number) return null;
  const number = row.number;
  const [stand, anhaenge, betrag, { bundesland }] = await Promise.all([
    rechnungsstand(id, row.contactId),
    listDraftAttachments(id),
    documentGross(row),
    loadCompany(),
  ]);
  const t = texts(row.language);
  const kaeufer = anSchuldner ? row.buyer : genannterKaeufer(row);
  const zahlbar = row.kind === "rechnung" && row.paymentMethod === "ueberweisung" && !row.factoring;
  const einbehalt = stand?.raten?.einbehalt ? einbehaltTeile(ratenStand(planAus(stand.raten), stand.offen), today()) : null;
  const jetzt = einbehalt?.jetzt ?? stand?.offen ?? 0;
  const offen = jetzt > 0 && row.currency === "EUR" ? jetzt : null;
  const titel = invoiceKindTitle(t, row);
  const heute = today();
  return {
    ansicht: {
      art: "rechnung",
      titel,
      nummer: number,
      datum: row.issueDate,
      sprache: row.language,
      waehrung: row.currency,
      status: stand?.offen === 0 && stand.kind === "rechnung" && !stand.cancelledBy ? "bezahlt" : (stand && RECHNUNG_STATUS[stand.listStatus]) || null,
      betrag,
      offen: zahlbar ? offen : null,
      einbehalt: einbehalt?.spaeter ?? null,
      frist: row.kind === "rechnung" ? (stand?.dueDate ?? row.dueDate) : null,
      // Skonto nur, solange noch nichts bezahlt ist und eine Frist läuft
      skonto:
        zahlbar && offen !== null && offen === row.gross
          ? skontoZahlfristen(row.skonto, row.issueDate, row.gross, bundesland)
              .filter((s) => s.paidBy >= heute)
              .map((s) => ({ bis: s.until, satz: s.percent, abzug: s.amount, betrag: s.payable }))
          : [],
      kunde: kaeufer?.name ?? "",
    },
    seller: row.seller,
    buyer: kaeufer,
    contactId: row.contactId,
    rechnungId: id,
    dateien: [
      // Ohne PDF ist die XML-Datei selbst das Original (#4203)
      ...(row.xmlFileSha256
        ? []
        : [
            pdfQuelle(`${titel} ${number}`, async () => {
              const pdf = await generatedPdf(row.pdf, row.pdfSha256);
              return pdf && { pdf, filename: invoiceFilename({ ...row, number }, "pdf") };
            }),
          ]),
      ...(row.xml
        ? [
            {
              key: "xml",
              name: row.xmlFileSha256 ? `${titel} ${number} (XML)` : "E-Rechnung (XML)",
              art: "xml" as const,
              size: row.xmlFileSha256 ? null : Buffer.byteLength(row.xml),
              laden: async () => ({
                bytes: new Uint8Array((await invoiceXml(row))!),
                filename: invoiceFilename({ ...row, number }, "xml"),
                mimeType: "application/xml",
              }),
            },
          ]
        : []),
      ...anhaenge.map((a) => anhang(a, loadInvoiceAttachment)),
    ],
  };
}

async function mahnung(id: string): Promise<GeladenerBeleg | null> {
  const t = schema.dunnings;
  const [row] = await db.select({ invoiceId: t.invoiceId, level: t.level, date: t.date, dueDate: t.dueDate, total: t.total }).from(t).where(eq(t.id, id));
  const beleg = row ? await rechnung(row.invoiceId, true) : null;
  if (!row || !beleg) return null;
  const titel = DUNNING_LEVELS[row.level as DunningLevel].label;
  const [bezug, ...rest] = beleg.dateien;
  return {
    ...beleg,
    ansicht: {
      ...beleg.ansicht,
      art: "mahnung",
      titel,
      datum: row.date,
      sprache: "de",
      waehrung: "EUR",
      betrag: row.total,
      frist: row.dueDate,
      skonto: [],
    },
    dateien: [pdfQuelle(`${titel} ${beleg.ansicht.nummer}`, () => loadDunningPdf(id)), { ...bezug!, key: "rechnung", art: "anhang" }, ...rest],
  };
}

async function auftragsbestaetigung(id: string): Promise<GeladenerBeleg | null> {
  const t = schema.orderConfirmations;
  const [row] = await db.select({ number: t.number, issueDate: t.issueDate, document: t.document, contactId: t.contactId }).from(t).where(eq(t.id, id));
  if (!row) return null;
  const { document: doc } = row;
  const sprache: Language = doc.language ?? "de";
  const titel = doc.title ?? texts(sprache).confirmation;
  return {
    ansicht: {
      ...ohneZahlung(sprache, doc.buyer),
      art: "auftragsbestaetigung",
      titel,
      nummer: row.number,
      datum: row.issueDate,
      waehrung: doc.currency ?? "EUR",
      betrag: doc.totals.gross,
    },
    seller: doc.seller,
    buyer: doc.buyer,
    contactId: row.contactId,
    dateien: [pdfQuelle(`${titel} ${row.number}`, () => loadOrderConfirmationPdf(id))],
  };
}

async function lieferschein(id: string): Promise<GeladenerBeleg | null> {
  const t = schema.deliveryNotes;
  const [row] = await db
    .select({
      number: t.number,
      issueDate: t.issueDate,
      document: t.document,
      contactId: t.contactId,
      storniert: sql<boolean>`exists (select 1 from delivery_note_cancellations c where c.delivery_note_id = delivery_notes.id)`,
      ersetzt: sql<boolean>`exists (select 1 from delivery_notes n where n.replaces_id = delivery_notes.id)`,
    })
    .from(t)
    .where(eq(t.id, id));
  if (!row) return null;
  const sprache: Language = row.document.language ?? "de";
  const titel = row.document.title ?? texts(sprache).deliveryNote;
  return {
    ansicht: {
      ...ohneZahlung(sprache, row.document.buyer),
      art: "lieferschein",
      titel,
      nummer: row.number,
      datum: row.issueDate,
      waehrung: "EUR",
      betrag: null,
      status: row.storniert ? "storniert" : row.ersetzt ? "ersetzt" : null,
    },
    seller: row.document.seller,
    buyer: row.document.buyer,
    contactId: row.contactId,
    dateien: [pdfQuelle(`${titel} ${row.number}`, () => deliveryNoteFile(id))],
  };
}

const ohneZahlung = (sprache: Language, buyer: Buyer) => ({ sprache, status: null, offen: null, frist: null, skonto: [], kunde: buyer.name });

const LADEN = { angebot, rechnung, mahnung, auftragsbestaetigung, lieferschein } as const;

export const ladeBeleg = ({ kind, id }: LinkBeleg): Promise<GeladenerBeleg | null> => LADEN[kind](id);
