import { KLARNA_KENNUNG, type ParsedStatement } from "@haben/import";
import { and, eq, like, notInArray, type SQL, sql } from "drizzle-orm";
import { type db, schema, type Tx } from "../../../db/index.ts";
import { BankError } from "../bank-error.ts";

/*
 * Ein Klarna-Konto gehört zu einem Händler (`merchant_id`): Er steht in der Kennung jeder Zeile, aus Datei wie aus Abruf. Eine Zeile
 * ohne Händler (der Bericht nennt ihn nicht) sagt nichts darüber aus.
 */
const t = schema.bankTransactions;
const haendler = sql<string>`split_part(${t.bankReference}, '|', 2)`;

/** Zeilen von Klarna, die einem anderen Händler gehören */
const fremdeZeilen = (eigener: string): SQL | undefined => and(like(t.bankReference, `${KLARNA_KENNUNG}%`), notInArray(haendler, ["", eigener]));

/** Konten mit Zeilen eines anderen Händlers, etwa aus einem Bericht: Sie bekommen keinen Abruf dieses Händlers */
export const kontenAndererHaendler = (tx: Tx | typeof db, eigener: string) => tx.select({ id: t.bankAccountId }).from(t).where(fremdeZeilen(eigener));

/** Lehnt eine Datei oder einen Abruf ab, wenn das Konto schon Zeilen eines anderen Händlers hat; ein zweites Konto trennt beide */
export async function pruefeKlarnaHaendler(tx: Tx, statement: ParsedStatement, konto: { id: string; name: string }, datei: string) {
  if (!statement.haendler) return;
  const [fremd] = await tx
    .select({ haendler })
    .from(t)
    .where(and(eq(t.bankAccountId, konto.id), fremdeZeilen(statement.haendler)))
    .limit(1);
  if (!fremd) return;
  throw new BankError(
    `${datei}: Diese Auszahlung gehört zum Klarna-Händler ${statement.haendler}, das Konto ${konto.name} zu ${fremd.haendler}. Leg für den zweiten Händler ein eigenes Klarna-Konto an.`,
  );
}
