import { type Cents, inCents, isKapitalgesellschaft, KASSEN_ARTEN, type KassenArt, kassenArtPosting } from "@haben/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { openBooks, openingCash, post } from "../buchhaltung/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { assertNeverNegative, CashError, type CashEntry, nextNumber } from "./cash.ts";
import { lockCash } from "./cash-lock.ts";
import { insertCashEntry } from "./settlement-store.ts";

/* Weitere Arten von Zeilen im Kassenbuch (kasse-erweitert.ts in @haben/core), darunter der Anfangsbestand */

export async function bucheKassenArt(
  tx: Tx,
  books: Awaited<ReturnType<typeof openBooks>>,
  { kind, date, amount, text }: { kind: KassenArt; date: string; amount: Cents; text: string },
): Promise<CashEntry> {
  const id = crypto.randomUUID();
  const journalEntryId = await post(tx, books, {
    date,
    description: text,
    sourceType: "kasse",
    sourceId: id,
    lines: kassenArtPosting(kind, amount, books.kontenrahmen),
  });
  const [row] = await insertCashEntry(tx, { id, number: await nextNumber(tx), date, amount, kind, text, journalEntryId });
  return row!;
}

export const eroeffnungSchema = z.object({
  date: z.iso.date(),
  amount: inCents(z.number().int().min(1, "Betrag fehlt").max(100_000_000)),
  text: z.string().trim().max(300).default(""),
});

/** Warum sich kein Anfangsbestand eintragen lässt; null = geht. `ohne` ist eine Zeile, die gleich storniert wird */
async function hindernis(q: Db | Tx, date: string | null, ohne?: string): Promise<string | null> {
  const { rechtsform } = await loadCompany(q);
  // Die Bilanz braucht den Bestand in der Eröffnung mit allen anderen Konten, sonst ginge 9000 nicht auf
  if (isKapitalgesellschaft(rechtsform)) return "Bei GmbH und UG steht der Anfangsbestand in der Eröffnung der Buchhaltung.";
  if ((await openingCash(q)).length > 0) return "Die Kasse hat schon einen Anfangsbestand aus der Eröffnung der Buchhaltung.";
  const c = schema.cashEntries;
  const gilt = and(
    isNull(c.reversesId),
    sql`not exists (select 1 from cash_entries r where r.reverses_id = ${c.id})`,
    ohne ? sql`${c.id} <> ${ohne}` : undefined,
  );
  const [schon] = await q
    .select({ number: c.number })
    .from(c)
    .where(and(gilt, eq(c.kind, "eroeffnung")));
  if (schon) return `Der Anfangsbestand steht schon im Kassenbuch (Nr. ${schon.number}). Storniere ihn, wenn er falsch ist.`;
  const [erste] = await q.select({ number: c.number, date: c.date }).from(c).where(gilt).orderBy(asc(c.date), asc(c.number)).limit(1);
  if (erste && date && date > erste.date) return `Im Kassenbuch gibt es schon frühere Zeilen (Nr. ${erste.number}). Der Anfangsbestand gehört an den Anfang.`;
  return null;
}

/** Trägt den Bestand ein, mit dem die Kasse beginnt; nach lockCash */
export async function eroeffneKasseIn(tx: Tx, input: z.input<typeof eroeffnungSchema>, today: string, ohne?: string): Promise<CashEntry> {
  const { date, amount, text } = eroeffnungSchema.parse(input);
  if (date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  const problem = await hindernis(tx, date, ohne);
  if (problem) throw new CashError(problem);
  return bucheKassenArt(tx, await openBooks(tx), { kind: "eroeffnung", date, amount, text: text || KASSEN_ARTEN.eroeffnung });
}

export function eroeffneKasse(actor: string, input: z.input<typeof eroeffnungSchema>, today: string): Promise<CashEntry> {
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    const row = await eroeffneKasseIn(tx, input, today);
    await assertNeverNegative(tx, row.date, 0);
    return row;
  });
}

/** Ob die Seite „Kasse eröffnen“ anbietet: noch kein Anfangsbestand, in welcher Form auch immer */
export const kasseEroeffenbar = async (): Promise<boolean> => (await hindernis(db, null)) === null;
