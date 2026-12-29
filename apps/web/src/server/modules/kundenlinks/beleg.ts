import { addDays, empfaengerFuerBeleg, germanDay, kontaktwege } from "@haben/core";
import { and, eq, max } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { documentLinks, type LinkKind, quoteAnswers } from "../../db/openbuch/kundenportal.ts";
import { PortalError } from "./einstellungen.ts";

/* Was ein Link über seinen Beleg wissen muss: ob er festgeschrieben ist, an wen er ging und wie lange er mindestens gebraucht wird. */

export interface LinkBeleg {
  kind: LinkKind;
  id: string;
}

type Anschrift = { name?: string; plz?: string; email?: string } | null | undefined;

export interface BelegFakten {
  number: string;
  buyer: Anschrift;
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

const rechnung = async (q: Db | Tx, id: string): Promise<BelegFakten | null> => {
  const [r] = await q
    .select({
      status: schema.invoices.status,
      number: schema.invoices.number,
      buyer: schema.invoices.buyer,
      contactId: schema.invoices.contactId,
      dueDate: schema.invoices.dueDate,
    })
    .from(schema.invoices)
    .where(eq(schema.invoices.id, id));
  return r?.status === "final" && r.number ? { number: r.number, buyer: r.buyer, contactId: r.contactId, noetigBis: r.dueDate } : null;
};

const LADEN: Record<LinkKind, (q: Db | Tx, id: string) => Promise<BelegFakten | null>> = {
  angebot,
  rechnung,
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
    const beleg = r ? await rechnung(q, r.invoiceId) : null;
    return beleg && r ? { ...beleg, noetigBis: r.dueDate } : null;
  },
};

export const belegFakten = ({ kind, id }: LinkBeleg, q: Db | Tx) => LADEN[kind](q, id);

/** Adressen, an die ein Einmalcode gehen kann: die Kontaktwege des Kunden, sonst die Adresse auf dem Beleg */
export async function codeAdressen(fakten: Pick<BelegFakten, "buyer" | "contactId">, q: Db | Tx): Promise<string[]> {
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
