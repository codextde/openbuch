import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { bankAusgeblendetSql, bankOpenAmountSql } from "../../db/bank-open.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { umsatzAusgeblendet } from "../../db/openbuch/bankabgleich.ts";
import { today } from "../../today.ts";
import { BankError } from "./bank-error.ts";
import { lockTransactions } from "./payment-booking.ts";
import { jeUmsatz, type Sammelergebnis, umsatzIdsSchema } from "./sammelaktionen.ts";

/*
 * Umsätze ausblenden und „Buchhaltung ab“ je Konto. Beides räumt nur die Liste der offenen auf; der Umsatz bleibt im Konto,
 * im Export und in der Vorprüfung, und zuordnen lässt er sich jederzeit.
 */

export const ausblendenSchema = z.object({
  transactionIds: umsatzIdsSchema,
  grund: z.string().trim().min(1, "Gib an, warum du den Umsatz ausblendest.").max(300),
});
export const einblendenSchema = z.object({ transactionIds: umsatzIdsSchema });

const istAusgeblendet = sql<boolean>`${bankAusgeblendetSql}`.mapWith(Boolean);

async function schreibe(actor: string, transactionId: string, ausgeblendet: boolean, grund: string) {
  await withActor(actor, async (tx) => {
    await lockTransactions(tx, [transactionId]);
    const t = schema.bankTransactions;
    const [umsatz] = await tx
      .select({ amount: t.amount, open: bankOpenAmountSql.mapWith(Number), schon: istAusgeblendet })
      .from(t)
      .where(eq(t.id, transactionId));
    if (!umsatz) throw new BankError("Umsatz nicht gefunden.");
    if (ausgeblendet && umsatz.open !== umsatz.amount) throw new BankError("Der Umsatz ist ganz oder teilweise zugeordnet und steht deshalb nicht offen.");
    // Ein zweiter Klick schreibt keine zweite Zeile
    if (umsatz.schon === ausgeblendet) return;
    await tx.insert(umsatzAusgeblendet).values({ transactionId, ausgeblendet, grund, createdBy: actor });
  });
}

export const blendeAus = (actor: string, { transactionIds, grund }: z.infer<typeof ausblendenSchema>): Promise<Sammelergebnis> =>
  jeUmsatz(transactionIds, (umsatz) => schreibe(actor, umsatz.id, true, grund));

export const blendeEin = (actor: string, { transactionIds }: z.infer<typeof einblendenSchema>): Promise<Sammelergebnis> =>
  jeUmsatz(transactionIds, (umsatz) => schreibe(actor, umsatz.id, false, ""));

export const buchhaltungAbSchema = z.object({ bankAccountId: z.uuid(), ab: z.iso.date().nullable() });

/** Die Spalte steht nicht in Habens Schema; bank_accounts trägt sie aus drizzle-openbuch */
const abSpalte = sql.identifier("openbuch_buchhaltung_ab");

/** Beginn je Konto und wie viele offene Umsätze davor liegen */
export async function buchhaltungAb(bankAccountId: string, vorschau: string | null = null): Promise<{ ab: string | null; davor: number }> {
  const [konto] = await db.execute<{ ab: string | null }>(sql`select ${abSpalte}::text as ab from bank_accounts where id = ${bankAccountId}::uuid`);
  const grenze = vorschau ?? konto?.ab ?? null;
  if (!grenze) return { ab: null, davor: 0 };
  const t = schema.bankTransactions;
  const davor = await db.$count(t, and(eq(t.bankAccountId, bankAccountId), lt(t.bookingDate, grenze), sql`${bankOpenAmountSql} = ${t.amount}`));
  return { ab: konto?.ab ?? null, davor };
}

const tagText = (tag: string) => tag.split("-").reverse().join(".");

/** Ein Beginn in der Zukunft oder nach der ersten Buchung am Konto blendete Umsätze der laufenden Buchhaltung aus */
async function pruefeBeginn(tx: Tx, bankAccountId: string, ab: string, heute: string): Promise<void> {
  if (ab > heute) throw new BankError("Das Datum liegt in der Zukunft.");
  const [erste] = await tx.execute<{ tag: string | null }>(sql`
    select min(t.booking_date)::text as tag from bank_transactions t join allocations a on a.transaction_id = t.id
     where t.bank_account_id = ${bankAccountId}::uuid and a.reverses_id is null
       and not exists (select 1 from allocations r where r.reverses_id = a.id)`);
  if (erste?.tag && ab > erste.tag) {
    throw new BankError(`Auf diesem Konto ist schon ein Umsatz vom ${tagText(erste.tag)} gebucht. Die Buchhaltung beginnt spätestens an diesem Tag.`);
  }
}

export async function setzeBuchhaltungAb(actor: string, { bankAccountId, ab }: z.infer<typeof buchhaltungAbSchema>, heute = today()): Promise<void> {
  await withActor(actor, async (tx) => {
    const a = schema.bankAccounts;
    const [konto] = await tx
      .select({ id: a.id })
      .from(a)
      .where(and(eq(a.id, bankAccountId), isNull(a.excludedAt)))
      .for("update");
    if (!konto) throw new BankError("Das Konto ist ausgeschlossen oder nicht mehr vorhanden.");
    if (ab) await pruefeBeginn(tx, bankAccountId, ab, heute);
    await tx.execute(sql`update bank_accounts set ${abSpalte} = ${ab}::date where id = ${bankAccountId}::uuid and ${abSpalte} is distinct from ${ab}::date`);
  });
}
