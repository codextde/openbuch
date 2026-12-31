import { buildRechtstextPdf } from "@haben/dokumente";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { type LegalTextKind, legalTexts } from "../../db/openbuch/kundenportal.ts";
import { attachmentFileProblem, storeAttachmentFile, type AttachmentFile } from "../../pdf-anhang.ts";
import { loadFile } from "../../storage.ts";
import { today } from "../../today.ts";
import { PortalError } from "../kundenlinks/index.ts";
import type { Datei } from "./beleg.ts";

/*
 * AGB und Widerrufsbelehrung der Firma, als Text oder PDF. Jede Änderung ist eine neue Fassung; welche bei einer Annahme galt,
 * steht an der Annahme. Einbezogen sind AGB nur, wenn der Kunde sie vor der Annahme lesen konnte (§ 305 Abs. 2 BGB).
 */

export type LegalText = typeof legalTexts.$inferSelect;

export const RECHTSTEXT_TITEL: Record<LegalTextKind, string> = { agb: "Allgemeine Geschäftsbedingungen", widerruf: "Widerrufsbelehrung" };

export const rechtstextSchema = z.object({
  kind: z.enum(["agb", "widerruf"]),
  body: z
    .string()
    .max(100_000, "Höchstens 100.000 Zeichen. Lade längere Texte als PDF hoch.")
    .transform((t) => t.replace(/\r\n?/g, "\n").trim()),
});

const hatInhalt = (row: LegalText) => row.body !== "" || row.sha256 !== null;

async function neueste(kind: LegalTextKind, q: Db | Tx): Promise<LegalText | null> {
  const [row] = await q.select().from(legalTexts).where(eq(legalTexts.kind, kind)).orderBy(desc(legalTexts.version)).limit(1);
  return row ?? null;
}

/** Die geltenden Fassungen; null, wo keine hinterlegt ist */
export async function geltendeRechtstexte(q: Db | Tx = db): Promise<Record<LegalTextKind, LegalText | null>> {
  const agb = await neueste("agb", q);
  const widerruf = await neueste("widerruf", q);
  return { agb: agb && hatInhalt(agb) ? agb : null, widerruf: widerruf && hatInhalt(widerruf) ? widerruf : null };
}

export async function rechtstext(id: string, q: Db | Tx = db): Promise<LegalText | null> {
  const [row] = await q.select().from(legalTexts).where(eq(legalTexts.id, id));
  return row ?? null;
}

async function neueFassung(
  tx: Tx,
  actor: string,
  kind: LegalTextKind,
  inhalt: Partial<Pick<LegalText, "body" | "filename" | "sha256" | "size">>,
): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`openbuch-rechtstext-${kind}`}))`);
  const bisher = await neueste(kind, tx);
  const gleich = bisher ? bisher.body === (inhalt.body ?? "") && bisher.sha256 === (inhalt.sha256 ?? null) : !inhalt.body && !inhalt.sha256;
  if (!gleich) await tx.insert(legalTexts).values({ kind, version: (bisher?.version ?? 0) + 1, ...inhalt, createdBy: actor });
}

/** Speichert einen Text als neue Fassung; ein leerer Text beendet die bisherige */
export async function saveLegalText(actor: string, input: z.input<typeof rechtstextSchema>): Promise<void> {
  const { kind, body } = rechtstextSchema.parse(input);
  await withActor(actor, (tx) => neueFassung(tx, actor, kind, { body }));
}

export async function saveLegalFile(actor: string, kind: LegalTextKind, file: AttachmentFile): Promise<void> {
  const problem = attachmentFileProblem(file);
  if (problem) throw new PortalError(problem);
  await withActor(actor, async (tx) => neueFassung(tx, actor, kind, await storeAttachmentFile(tx, file)));
}

/** Ein Rechtstext als PDF, ein eingegebener Text gesetzt; so geht er mit der Bestätigung an den Kunden (§ 312f BGB) */
export async function rechtstextDatei(row: LegalText, firma: string): Promise<Datei> {
  const titel = RECHTSTEXT_TITEL[row.kind];
  const bytes = row.sha256
    ? await loadFile(row.sha256)
    : await buildRechtstextPdf({ titel, firma, fassung: `Fassung ${row.version}`, text: row.body, tag: today(row.createdAt) });
  return { bytes, filename: `${titel}.pdf`, mimeType: "application/pdf" };
}

/** Stand für die Einstellungen; ohne geltende Fassung null */
export async function rechtstextStand(kind: LegalTextKind) {
  const row = (await geltendeRechtstexte())[kind];
  return row && { id: row.id, version: row.version, body: row.body, filename: row.filename, createdAt: row.createdAt };
}
