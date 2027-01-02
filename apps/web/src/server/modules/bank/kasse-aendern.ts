import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { openBooks, periodReported } from "../buchhaltung/index.ts";
import { assertNeverNegative, CashError, type CashEntry, cashInputSchema, createCashEntryIn, reverseCashEntryIn } from "./cash.ts";
import { bareinnahmeKostenstellen, bookCashIncome, cashIncomeInputSchema } from "./cash-income.ts";
import { lockCash } from "./cash-lock.ts";
import { eroeffneKasseIn, eroeffnungSchema } from "./kasse-arten.ts";
import { merkeNachtrag, pruefeLadenkasse } from "./openbuch/ladenkasse-pflicht.ts";

/*
 * Kassenzeile mit Grund stornieren oder ändern. Geändert wird nichts Gebuchtes (GoBD, BMF vom 28.11.2019, Rz. 107 ff.):
 * In einem Schritt entstehen die Gegenzeile und eine neue Zeile mit neuer Nummer.
 */

export const kassenStornoSchema = z.object({
  id: z.uuid(),
  grund: z.string().trim().max(200).default(""),
  /** Tag der Gegenzeile: heute oder, solange der Zeitraum offen ist, der Tag der falschen Zeile */
  am: z.enum(["heute", "ursprung"]).default("heute"),
});

export const kassenAenderungSchema = z.object({
  // Wer eine Zeile durch eine andere ersetzt, sagt warum; der Grund steht im Text der Gegenzeile
  storno: kassenStornoSchema.extend({ grund: z.string().trim().min(1, "Gib den Grund an.").max(200) }),
  neu: z.discriminatedUnion("art", [
    z.object({ art: z.literal("bewegung"), ...cashInputSchema.shape }),
    z.object({ art: z.literal("einnahme"), ...cashIncomeInputSchema.shape }),
    z.object({ art: z.literal("eroeffnung"), ...eroeffnungSchema.shape }),
  ]),
});

async function storniereIn(tx: Tx, { id, grund, am }: z.output<typeof kassenStornoSchema>, today: string): Promise<{ storno: CashEntry; datum: string }> {
  const c = schema.cashEntries;
  const [zeile] = await tx.select({ date: c.date }).from(c).where(eq(c.id, id));
  if (!zeile) throw new CashError("Kassenbuchung nicht gefunden.");
  if (am === "ursprung" && (await periodReported(tx, zeile.date))) {
    throw new CashError("Der Zeitraum dieser Zeile ist schon gemeldet oder abgeschlossen. Storniere mit dem heutigen Datum.");
  }
  return { storno: await reverseCashEntryIn(tx, id, am === "heute" ? today : zeile.date, { grund }), datum: zeile.date };
}

export function storniereKassenzeile(actor: string, input: z.input<typeof kassenStornoSchema>, today: string): Promise<CashEntry> {
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    const { storno } = await storniereIn(tx, kassenStornoSchema.parse(input), today);
    await assertNeverNegative(tx, storno.date, 0);
    return storno;
  });
}

async function bucheNeu(
  tx: Tx,
  actor: string,
  { art, ...neu }: z.output<typeof kassenAenderungSchema>["neu"],
  today: string,
  { id: statt, grund }: z.output<typeof kassenStornoSchema>,
): Promise<CashEntry> {
  if (art === "bewegung") return createCashEntryIn(tx, neu as z.output<typeof cashInputSchema>, today);
  if (art === "eroeffnung") return eroeffneKasseIn(tx, neu, today, statt);
  const { steuer, kost1Id, kost2Id, ...einnahme } = cashIncomeInputSchema.parse(neu);
  if (einnahme.date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  // Eine Zeile von vor der Ladenkasse zu berichtigen hat schon einen Grund
  const nachtrag = await pruefeLadenkasse(tx, einnahme.date, grund);
  const books = await openBooks(tx);
  const kostenstellen = await bareinnahmeKostenstellen(tx, books, { kost1Id, kost2Id }, "Bareinnahme");
  const row = await bookCashIncome(tx, books, { ...einnahme, angabe: steuer, kostenstellen });
  await merkeNachtrag(tx, actor, row.id, nachtrag);
  return row;
}

/** Storno und neue Zeile in einer Transaktion; der Bestand muss erst danach stimmen */
export function aendereKassenzeile(actor: string, input: z.input<typeof kassenAenderungSchema>, today: string): Promise<{ storno: number; neu: number }> {
  const { storno: angaben, neu } = kassenAenderungSchema.parse(input);
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    const { storno } = await storniereIn(tx, angaben, today);
    const zeile = await bucheNeu(tx, actor, neu, today, angaben);
    await assertNeverNegative(tx, [storno.date, zeile.date].sort()[0]!, 0);
    return { storno: storno.number, neu: zeile.number };
  });
}
