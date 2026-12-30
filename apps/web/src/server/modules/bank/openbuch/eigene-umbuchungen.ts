import { suggestDirectBooking } from "@haben/core";
import { and, inArray, sql } from "drizzle-orm";
import { bankOpenAmountSql } from "../../../db/bank-open.ts";
import { db, schema } from "../../../db/index.ts";
import { ownAccounts } from "../accounts.ts";
import { referenzGegenbuchungen } from "../geldtransit-referenz.ts";
import { geldtransitVorschlag } from "../geldtransit-vorschlag.ts";

const t = schema.bankTransactions;

/** Schon feststehend: so zugeordnet, die IBAN eines eigenen Kontos oder eine Umbuchung, die OpenBuch überwiesen hat */
const stehtFest = sql<boolean>`(
  exists (select 1 from allocations z where z.transaction_id = bank_transactions.id and z.kind = 'geldtransit' and z.reverses_id is null
    and not exists (select 1 from allocations r where r.reverses_id = z.id))
  or exists (select 1 from bank_accounts e where e.iban <> '' and upper(replace(e.iban, ' ', '')) = upper(replace(bank_transactions.counterparty_iban, ' ', '')))
  or exists (select 1 from openbuch_ueberweisung_posten p where p.art = 'eigen'
    and (p.end_to_end_id = bank_transactions.end_to_end_id or position(p.end_to_end_id in bank_transactions.purpose) > 0)))`;

/**
 * Welche dieser Umsätze nur Geld zwischen eigenen Konten bewegen, auch ohne IBAN: Kreditkartenabrechnung, Auszahlung von PayPal.
 * Dieselben Regeln wie die Vorschläge im Bankabgleich; nur die andere Seite darf noch fehlen, sie kommt oft erst mit dem nächsten
 * Abruf. Ein Einkauf mit PayPal braucht sie: Ohne sie ist er eine Zahlung.
 */
export async function eigeneUmbuchungen(ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const umsaetze = await db
    .select({
      id: t.id,
      bankAccountId: t.bankAccountId,
      bookingDate: t.bookingDate,
      amount: t.amount,
      open: bankOpenAmountSql.mapWith(Number),
      currency: t.currency,
      counterpartyName: t.counterpartyName,
      counterpartyIban: t.counterpartyIban,
      purpose: t.purpose,
      bankReference: t.bankReference,
      endToEndId: t.endToEndId,
      type: t.type,
      stehtFest,
    })
    .from(t)
    .where(and(inArray(t.id, [...ids])));
  const konten = await ownAccounts();
  const eigene = new Set([...umsaetze.filter((umsatz) => umsatz.stehtFest).map(({ id }) => id), ...(await referenzGegenbuchungen(umsaetze, konten)).keys()]);
  for (const umsatz of umsaetze) {
    const konto = konten.find(({ id }) => id === umsatz.bankAccountId);
    const direkt = konto && !eigene.has(umsatz.id) ? suggestDirectBooking(umsatz, konto, konten) : null;
    if (!konto || !direkt || (direkt.kind !== "geldtransit" && direkt.kind !== "privat")) continue;
    const einkauf = direkt.requiresCounterpart === true && !direkt.kartenausgleich && umsatz.amount < 0;
    if (!einkauf || (await geldtransitVorschlag(umsatz, konto, konten)).direct) eigene.add(umsatz.id);
  }
  return eigene;
}
