import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { mailContents } from "../../../db/openbuch/mail.ts";

/* Was zu einem Beleg per E-Mail hinausging, aus dem Protokoll */

/** Text und Anhänge sind gespeichert und lassen sich ansehen; ältere Zeilen haben beides nicht */
export const INHALT = sql<boolean>`exists (select 1 from openbuch_mail_contents where id = mail_log.id)`;
const vomEntwurf = (id: string) => sql`${schema.mailLog.id} in (select id from ${mailContents} where ${mailContents.draftId} = ${id})`;

/** Versand zu einer Rechnung samt ihrer Mahnungen und Ratenzahlungen und des Entwurfs, neueste zuerst; `ansehen`: Text und Anhänge lassen sich öffnen */
export async function mailsForInvoice(invoiceId: string, { ansehen = true }: { ansehen?: boolean } = {}) {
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
      inhalt: ansehen ? INHALT : sql<boolean>`false`,
    })
    .from(schema.mailLog)
    .leftJoin(schema.dunnings, eq(schema.dunnings.id, schema.mailLog.dunningId))
    .where(
      or(
        and(eq(schema.mailLog.invoiceId, invoiceId), inArray(schema.mailLog.kind, ["rechnung", "mahnung", "ruecknahme", "ratenzahlung"])),
        vomEntwurf(invoiceId),
      ),
    )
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
      sentFolder: schema.mailLog.sentFolder,
      sentFolderError: schema.mailLog.sentFolderError,
      attachments: schema.mailLog.attachments,
      createdAt: schema.mailLog.createdAt,
      inhalt: INHALT,
    })
    .from(schema.mailLog)
    .where(or(eq(schema.mailLog.quoteId, quoteId), vomEntwurf(quoteId)))
    .orderBy(desc(schema.mailLog.createdAt));
}

/** Versand einer Auftragsbestätigung, eines Lieferscheins oder eines Entwurfs, neueste zuerst; der Entwurf behält ihn nach dem Festschreiben */
export async function mailsForBeleg(beleg: "auftragsbestaetigung" | "lieferschein" | "entwurf", id: string) {
  const spalte = { auftragsbestaetigung: mailContents.orderConfirmationId, lieferschein: mailContents.deliveryNoteId, entwurf: mailContents.draftId }[beleg];
  const { kind, recipient, subject, ok, error, sentFolder, sentFolderError, attachments, createdAt } = schema.mailLog;
  return db
    .select({ id: schema.mailLog.id, kind, recipient, subject, ok, error, sentFolder, sentFolderError, attachments, createdAt, inhalt: INHALT })
    .from(schema.mailLog)
    .innerJoin(mailContents, eq(mailContents.id, schema.mailLog.id))
    .where(eq(spalte, id))
    .orderBy(desc(schema.mailLog.createdAt));
}
