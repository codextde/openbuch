import { sql } from "drizzle-orm";
import type { Tx } from "../../../db/index.ts";

/**
 * Nummer der gebuchten Reise, die für diesen Tag schon Verpflegung des Inhabers abrechnet, sonst null. Je Tag gibt es nur eine Pauschale
 * (§ 9 Abs. 4a EStG). Umgekehrt rechnet eine Reise eine einzeln gebuchte Pauschale an (reisen/person.ts).
 */
export async function reiseMitVerpflegung(tx: Tx, datum: string): Promise<string | null> {
  const [zeile] = await tx.execute<{ nummer: string }>(sql`
    select r.nummer from openbuch_reisen r
     where r.reisender = 'inhaber' and r.gebucht_at is not null and ${datum}::date between r.beginn and r.ende
       and not exists (select 1 from openbuch_reise_stornos s where s.reise_id = r.id)
       and exists (select 1 from jsonb_array_elements(r.abrechnung -> 'tage') t where t ->> 'datum' = ${datum}::text and (t ->> 'betrag')::bigint > 0)
     limit 1`);
  return zeile?.nummer ?? null;
}
