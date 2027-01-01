import { addDays, empfaengerFuerBeleg, germanDay, kontaktwege } from "@haben/core";
import { type Buyer, type Empfaenger, kaeuferAusEmpfaenger, parseEInvoiceXml } from "@haben/dokumente";
import { and, eq, max } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { land } from "../../../lib/land.ts";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { documentLinks, type LinkKind, quoteAnswers } from "../../db/openbuch/kundenportal.ts";
import { PortalError } from "./einstellungen.ts";

/* Was ein Link über seinen Beleg wissen muss: ob er festgeschrieben ist, an wen er ging und wie lange er mindestens gebraucht wird. */

export interface LinkBeleg {
  kind: LinkKind;
  id: string;
}

type Anschrift =
  | { name?: string; plz?: string; email?: string; empfaenger?: { name?: string | undefined; email?: string | undefined } | undefined }
  | null
  | undefined;

export interface BelegFakten {
  number: string;
  buyer: Anschrift;
  /** Öffnet den Link neben der von `buyer` */
  auchPlz?: string | undefined;
  contactId: string | null;
  /** Bis dahin braucht der Kunde den Link mindestens: Gültigkeit des Angebots, Frist der Zahlung */
  noetigBis: string | null;
}

/** Spalte des Links je Belegart */
export const LINK_SPALTE = {
  angebot: "quoteId",
  auftragsbestaetigung: "orderConfirmationId",
  lieferschein: "deliveryNoteId",
  rechnung: "invoiceId",
  mahnung: "dunningId",
} as const satisfies Record<LinkKind, keyof typeof documentLinks.$inferSelect>;

export const linkSpalte = (kind: LinkKind): PgColumn => documentLinks[LINK_SPALTE[kind]];

const angebot = async (q: Db | Tx, id: string): Promise<BelegFakten | null> => {
  const [r] = await q.select().from(schema.quotes).where(eq(schema.quotes.id, id));
  if (r?.status !== "final" || !r.number) return null;
  return { number: r.number, buyer: r.buyer, contactId: r.contactId, noetigBis: (await widerrufBis(q, id)) ?? r.validUntil };
};

/** So lange kann ein Verbraucher spätestens widerrufen: 12 Monate und 14 Tage (§ 356 Abs. 3 BGB), hier mit etwas Luft */
export const WIDERRUF_TAGE = 385;

/** Hat ein Verbraucher das Angebot online angenommen, muss die Funktion zum Widerruf so lange erreichbar sein (§ 356a Abs. 1 BGB) */
export async function widerrufBis(q: Db | Tx, quoteId: string): Promise<string | null> {
  const a = quoteAnswers;
  const [r] = await q
    .select({ am: max(a.createdAt) })
    .from(a)
    .where(and(eq(a.quoteId, quoteId), eq(a.channel, "online"), eq(a.answer, "angenommen"), eq(a.customerType, "privat")));
  return r?.am ? addDays(germanDay(r.am), WIDERRUF_TAGE) : null;
}

type Rechnungskopf = Pick<
  typeof schema.invoices.$inferSelect,
  "buyer" | "externalSource" | "lexofficeVoucherId" | "format" | "currency" | "variant" | "gross" | "taxTreatment" | "xml"
>;

const istUebernommen = (r: Rechnungskopf) => r.externalSource === schema.FREMDSYSTEM || r.lexofficeVoucherId !== null;

/** Der Empfänger hinter dem Sammelkontakt, wie ihn Belege aus OpenBuch seit #4486 nennen; sonst null */
function empfaengerDahinter(r: Rechnungskopf): Buyer | null {
  return !istUebernommen(r) && r.buyer ? kaeuferAusEmpfaenger(r.buyer, r, land.inland) : null;
}

/** Vor #4486 kannten Storno und Korrektur den Empfänger schon (#4484), das Blatt nennt aber den Sammelkontakt */
function blattNenntKontakt({ xml, buyer }: Rechnungskopf): boolean {
  return xml !== null && kaeuferAusXml(xml)?.name === buyer?.name;
}

function kaeuferAusXml(xml: string) {
  try {
    return parseEInvoiceXml(xml).buyer;
  } catch {
    return undefined;
  }
}

/** Wen eine Rechnung als Käufer nennt: stellt OpenBuch sie aus, auch den Empfänger hinter einem Sammelkontakt (#4486) */
export function genannterKaeufer(r: Rechnungskopf): Buyer | null {
  const empfaenger = empfaengerDahinter(r);
  return empfaenger && !blattNenntKontakt(r) ? empfaenger : r.buyer;
}

async function amSammelkontakt(q: Db | Tx, id: string): Promise<boolean> {
  const { contacts: c, invoices: i } = schema;
  const [kontakt] = await q
    .select({ sammel: c.isSammelkontakt })
    .from(i)
    .innerJoin(c, eq(c.id, heutigerKontakt(i.id, i.contactId)))
    .where(eq(i.id, id));
  return kontakt?.sammel === true;
}

/**
 * An wen eine Mahnung geht: am Sammelkontakt an den Empfänger der Rechnung (#4485), auch wenn sie übernommen ist. Vor #4484 steht er
 * nur in ihrer E-Rechnung (mahnanschrift.ts); hier reicht dann sein Name, und der Link fragt nach einem Einmalcode.
 */
export async function gemahnterKaeufer(q: Db | Tx, id: string, r: Rechnungskopf): Promise<Buyer | null> {
  const ausDatei = !r.buyer?.empfaenger && istUebernommen(r) && r.xml !== null && (await amSammelkontakt(q, id));
  const empfaenger: Empfaenger | undefined = ausDatei ? { name: kaeuferAusXml(r.xml!)?.name ?? "" } : r.buyer?.empfaenger;
  if (!r.buyer || !empfaenger?.name) return r.buyer;
  const { name, strasse = "", plz = "", ort = "", land: staat = r.buyer.land, email } = empfaenger;
  const anschrift = { name, strasse, plz, ort, land: staat, ...(email ? { email } : {}) };
  return { ...anschrift, empfaenger: anschrift };
}

/** `gemahnt`: für eine Mahnung zu ihr */
const rechnung = async (q: Db | Tx, id: string, gemahnt = false): Promise<BelegFakten | null> => {
  const { status, number, buyer, contactId, dueDate, externalSource, lexofficeVoucherId, format, currency, variant, gross, taxTreatment, xml } =
    schema.invoices;
  const [r] = await q
    .select({ status, number, buyer, contactId, dueDate, externalSource, lexofficeVoucherId, format, currency, variant, gross, taxTreatment, xml })
    .from(schema.invoices)
    .where(eq(schema.invoices.id, id));
  if (r?.status !== "final" || !r.number) return null;
  const fakten = { number: r.number, contactId: r.contactId, noetigBis: r.dueDate };
  // Frühere Mahnungen nennen noch den Sammelkontakt
  if (gemahnt) return { ...fakten, buyer: await gemahnterKaeufer(q, id, r), auchPlz: r.buyer?.plz };
  // Die E-Mail zu einem Storno von damals geht heute an den Empfänger: Auch er öffnet den Link mit seiner Postleitzahl
  return { ...fakten, buyer: genannterKaeufer(r), auchPlz: empfaengerDahinter(r)?.plz };
};

const LADEN: Record<LinkKind, (q: Db | Tx, id: string) => Promise<BelegFakten | null>> = {
  angebot,
  rechnung: (q, id) => rechnung(q, id),
  auftragsbestaetigung: async (q, id) => {
    const t = schema.orderConfirmations;
    const [r] = await q.select({ number: t.number, document: t.document, contactId: t.contactId }).from(t).where(eq(t.id, id));
    return r ? { number: r.number, buyer: r.document.buyer, contactId: r.contactId, noetigBis: null } : null;
  },
  lieferschein: async (q, id) => {
    const t = schema.deliveryNotes;
    const [r] = await q.select({ number: t.number, document: t.document, contactId: t.contactId }).from(t).where(eq(t.id, id));
    return r ? { number: r.number, buyer: r.document.buyer, contactId: r.contactId, noetigBis: null } : null;
  },
  mahnung: async (q, id) => {
    const t = schema.dunnings;
    const [r] = await q.select({ invoiceId: t.invoiceId, dueDate: t.dueDate }).from(t).where(eq(t.id, id));
    const beleg = r ? await rechnung(q, r.invoiceId, true) : null;
    return beleg && r ? { ...beleg, noetigBis: r.dueDate } : null;
  },
};

export const belegFakten = ({ kind, id }: LinkBeleg, q: Db | Tx) => LADEN[kind](q, id);

/** Adressen, an die ein Einmalcode gehen kann: die Kontaktwege des Kunden, sonst die Adresse auf dem Beleg */
export async function codeAdressen(fakten: Pick<BelegFakten, "buyer" | "contactId">, q: Db | Tx): Promise<string[]> {
  const { name, empfaenger } = fakten.buyer ?? {};
  // Den Empfänger hinter dem Sammelkontakt bestimmt sein Beleg, der Kontakt ist nicht seiner
  if (empfaenger && empfaenger.name === name) {
    const adresse = z.email().safeParse(empfaenger.email?.trim());
    return adresse.success ? [adresse.data] : [];
  }
  const t = schema.contacts;
  const [contact] = fakten.contactId
    ? await q.select({ kommunikation: t.kommunikation, email: t.email, telefon: t.telefon }).from(t).where(eq(t.id, fakten.contactId))
    : [];
  return empfaengerFuerBeleg(kontaktwege(contact ?? {}), "rechnung", fakten.buyer?.email?.trim() ?? "").adressen;
}

export async function belegFuerLink(beleg: LinkBeleg, q: Db | Tx): Promise<BelegFakten> {
  const fakten = await belegFakten(beleg, q);
  if (!fakten) throw new PortalError("Einen Kundenlink gibt es nur für festgeschriebene Belege.");
  return fakten;
}

/** Letzter Tag des Links: die eingestellte Frist, mindestens 14 Tage über das hinaus, was der Beleg braucht */
export function linkBis(heute: string, validDays: number, noetigBis: string | null): string {
  const frist = addDays(heute, validDays);
  const beleg = noetigBis && addDays(noetigBis, 14);
  return beleg && beleg > frist ? beleg : frist;
}
