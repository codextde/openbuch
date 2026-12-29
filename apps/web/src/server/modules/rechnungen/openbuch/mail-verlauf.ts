import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";

/* Was zu einem Beleg per E-Mail hinausging, aus dem Protokoll */

/** Versand zu einer Rechnung samt ihrer Mahnungen und Ratenzahlungen, neueste zuerst */
export async function mailsForInvoice(invoiceId: string) {
  return db
    .select({
      id: schema.mailLog.id,
      kind: schema.mailLog.kind,
      recipient: schema.mailLog.recipient,
      subject: schema.mailLog.subject,
      ok: schema.mailLog.ok,
      error: schema.mailLog.error,
      sentFolder: schema.mailLog.sentFolder,
      sentFolderError: schema.mailLog.sentFolderError,
      attachments: schema.mailLog.attachments,
      dunningId: schema.mailLog.dunningId,
      /** Zahlungserinnerung, die Haben vorbereitet hat (#4064) */
      vorbereitet: sql<boolean>`coalesce(${schema.dunnings.prepared}, false)`,
      createdAt: schema.mailLog.createdAt,
    })
    .from(schema.mailLog)
    .leftJoin(schema.dunnings, eq(schema.dunnings.id, schema.mailLog.dunningId))
    .where(and(eq(schema.mailLog.invoiceId, invoiceId), inArray(schema.mailLog.kind, ["rechnung", "mahnung", "ruecknahme", "ratenzahlung"])))
    .orderBy(desc(schema.mailLog.createdAt));
}

/** Versand eines Angebots, neueste zuerst */
export async function mailsForQuote(quoteId: string) {
  return db
    .select({
      id: schema.mailLog.id,
      kind: schema.mailLog.kind,
      recipient: schema.mailLog.recipient,
      subject: schema.mailLog.subject,
      ok: schema.mailLog.ok,
      error: schema.mailLog.error,
      attachments: schema.mailLog.attachments,
      createdAt: schema.mailLog.createdAt,
    })
    .from(schema.mailLog)
    .where(eq(schema.mailLog.quoteId, quoteId))
    .orderBy(desc(schema.mailLog.createdAt));
}
