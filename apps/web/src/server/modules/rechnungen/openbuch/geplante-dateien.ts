import { and, eq, ne, or, sql } from "drizzle-orm";
import { db, type Tx } from "../../../db/index.ts";
import { scheduledMailZusatz as t } from "../../../db/openbuch/mail.ts";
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
