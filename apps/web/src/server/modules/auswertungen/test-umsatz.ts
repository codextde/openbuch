import type { Umgebung } from "./test-korrektur-ausbuchung.ts";

/** Umsatz auf dem Geschäftskonto mit Zweck und Gegen-IBAN; für Tests, denen Name und Betrag nicht reichen */
export async function umsatzMit(
  u: Umgebung,
  { betrag, datum = "2026-10-01", name = "", zweck = "", iban = null }: { betrag: number; datum?: string; name?: string; zweck?: string; iban?: string | null },
): Promise<string> {
  u.zaehler += 1;
  const [abruf] = await u.sql<{ id: string }[]>`
    insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
    values (${u.kontoId}, ${`umsatz${u.zaehler}.csv`}, ${String(u.zaehler).padStart(64, "b")}, 'swan', 1, 0) returning id`;
  const [zeile] = await u.sql<{ id: string }[]>`
    insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
    values (${u.kontoId}, ${abruf!.id}, ${datum}, ${betrag}, ${name}, ${iban}, ${zweck}, ${`h${u.zaehler}`}) returning id`;
  return zeile!.id;
}
