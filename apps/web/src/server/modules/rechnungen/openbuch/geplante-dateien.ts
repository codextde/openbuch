import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../../../db/index.ts";
import { scheduledMailZusatz as t } from "../../../db/openbuch/mail.ts";
import { MailError } from "../../mail/index.ts";
import type { Dateiwahl } from "./versand-dateien.ts";

/* Die gewählten Dateien eines geplanten Versands; ohne Wahl gelten zum Termin die der Vorlage */

/** Schreibt nur eine Änderung, sonst stünde jedes Planen zweimal im Änderungsprotokoll */
export const planeDateien = (tx: Tx, id: string, { dateien, anPdf = false }: Dateiwahl) =>
  tx
    .update(t)
    .set({ dateien: dateien ?? null, anPdf })
    .where(and(eq(t.id, id), or(ne(t.anPdf, anPdf), sql`${t.dateien} is distinct from ${dateien ? JSON.stringify(dateien) : null}::text::jsonb`)));

export async function geplanteDateien(id: string): Promise<Dateiwahl> {
  const [row] = await db.select({ dateien: t.dateien, anPdf: t.anPdf }).from(t).where(eq(t.id, id));
  return row ? { ...(row.dateien ? { dateien: row.dateien } : {}), anPdf: row.anPdf } : {};
}

/** Wahl am noch nicht gesendeten geplanten Versand des Belegs; leer, wenn keiner geplant ist */
export async function geplanteWahl(ziel: string, id: string): Promise<Dateiwahl> {
  if (ziel !== "rechnung" && ziel !== "angebot") return {};
  const m = schema.scheduledMails;
  const [row] = await db
    .select({ id: m.id })
    .from(m)
    .where(and(eq(ziel === "rechnung" ? m.invoiceId : m.quoteId, id), inArray(m.status, ["planned", "failed", "unresolved"])));
  return row ? geplanteDateien(row.id) : {};
}

/**
 * Mit welchen Dateien eine E-Mail aus dem Formular hinausgeht. Hat es die Liste nicht geladen, bleiben die geplanten. Wer die
 * Unterlagen am Kontakt nicht sieht, kann keine dazunehmen; die schon geplanten bleiben, statt unbemerkt wegzufallen.
 */
export async function dateienAusFormular<T extends { kind: string; id: string; mail: Dateiwahl }>(eingabe: T, siehtUnterlagen: boolean): Promise<T> {
  const { kind, id, mail } = eingabe;
  const { dateien } = mail;
  if (dateien && siehtUnterlagen) return eingabe;
  const geplant = await geplanteWahl(kind, id);
  if (!dateien) return geplant.dateien ? { ...eingabe, mail: { ...mail, ...geplant } } : eingabe;
  const bleiben = (geplant.dateien ?? []).filter((d) => d.art === "unterlage");
  if (dateien.some((d) => d.art === "unterlage" && !bleiben.some((b) => b.id === d.id)))
    throw new MailError("Für Unterlagen am Kontakt fehlt deinem Zugang das Recht.");
  const fehlende = bleiben.filter((b) => !dateien.some((d) => d.id === b.id));
  return { ...eingabe, mail: { ...mail, dateien: [...dateien, ...fehlende] } };
}
