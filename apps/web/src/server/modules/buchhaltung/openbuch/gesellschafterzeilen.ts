import { isKommanditgesellschaft, type PostingLine, teilhafterKonto } from "@haben/core";
import { desc, eq } from "drizzle-orm";
import { schema, type Tx } from "../../../db/index.ts";
import { gesellschafterRolle } from "../../stammdaten/index.ts";
import type { Books, Posting } from "../ledger-typen.ts";

/**
 * Zeilen einer Buchung für einen Kommanditisten: Einlagen und Entnahmen stehen auf seinen Privatkonten (SKR03 1900–1999, SKR04
 * 2500–2799) statt auf denen der persönlich Haftenden. So reicht überall im Programm die Wahl der Person.
 *
 * Ein Storno spiegelt die Konten der Ursprungsbuchung. Ist sie erst nachträglich einem Kommanditisten zugeordnet, stehen ihre
 * Beträge schon auf seinen Konten (kommanditist-umbuchen.ts), und der Storno nimmt sie dort heraus.
 */
export async function gesellschafterzeilen(tx: Tx, books: Books, posting: Posting, partnerDesUrsprungs: number | null): Promise<PostingLine[]> {
  const { lines, reversesId, kontenUnveraendert } = posting;
  if (kontenUnveraendert || !isKommanditgesellschaft(books.rechtsform) || partnerDesUrsprungs !== null) return lines;
  if (!lines.some((l) => teilhafterKonto(books.kontenrahmen, l.account) !== l.account)) return lines;
  const partner = reversesId ? await zugeordnet(tx, reversesId) : posting.gbrPartnerNumber;
  if (!partner || (await gesellschafterRolle(tx, partner)) !== "teilhafter") return lines;
  return lines.map((l) => ({ ...l, account: teilhafterKonto(books.kontenrahmen, l.account) }));
}

async function zugeordnet(tx: Tx, entryId: string): Promise<number | undefined> {
  const a = schema.gbrAssignments;
  const [row] = await tx.select({ partner: a.partnerNumber }).from(a).where(eq(a.journalEntryId, entryId)).orderBy(desc(a.version)).limit(1);
  return row?.partner;
}
