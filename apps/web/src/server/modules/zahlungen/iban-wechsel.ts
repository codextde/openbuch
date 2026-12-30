import { addDays } from "@haben/core";
import { type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "../../db/index.ts";
import { today } from "../../today.ts";

/** So lange warnt Haben, nachdem ein Kontakt eine neue IBAN bekommen hat */
export const IBAN_WECHSEL_TAGE = 30;

/** Wert für `iban_seit` beim Ändern: jetzt, wenn die neue IBAN eine andere ablöst */
export const ibanSeitBeiWechsel = (iban: AnyPgColumn, seit: AnyPgColumn, neu: string): SQL<Date | null> =>
  sql`case when ${iban} not in ('', ${neu}) then now() else ${seit} end`;

/**
 * Seit wann eine IBAN am Kontakt steht, wenn sie dort eine andere abgelöst oder ergänzt hat und das höchstens 30 Tage her
 * ist: Ein angeblich neues Konto ist der übliche Weg beim Rechnungsbetrug. Ein Kontakt, dessen erste IBAN das ist, zählt
 * nicht. Schlüssel: Kontakt und IBAN.
 */
export async function juengsteIbanWechsel(ziele: readonly { contactId: string; iban: string }[], now = new Date()): Promise<Map<string, string>> {
  if (ziele.length === 0) return new Map();
  const seit = addDays(today(now), -IBAN_WECHSEL_TAGE);
  const rows = await db.execute<{ contact_id: string; iban: string; seit: string }>(sql`
    with ziel as (select * from jsonb_to_recordset(${JSON.stringify(ziele)}::text::jsonb) as z("contactId" uuid, iban text)),
    stand as (
      select v.contact_id, v.created_at, replace(coalesce(v.data ->> 'iban', ''), ' ', '') as iban, coalesce(v.data -> 'bankverbindungen', '[]'::jsonb) as liste
        from contact_versions v where v.contact_id in (select "contactId" from ziel)),
    erste as (
      select z."contactId" as contact_id, z.iban, min(s.created_at) as am
        from ziel z join stand s on s.contact_id = z."contactId" and (s.iban = z.iban or s.liste @> jsonb_build_array(jsonb_build_object('iban', z.iban)))
       group by 1, 2)
    select e.contact_id, e.iban, to_char(e.am at time zone 'Europe/Berlin', 'YYYY-MM-DD') as seit
      from erste e
     where (e.am at time zone 'Europe/Berlin')::date >= ${seit}::date
       and exists (select 1 from stand s where s.contact_id = e.contact_id and s.created_at < e.am and s.iban not in ('', e.iban))`);
  return new Map(rows.map((r) => [`${r.contact_id} ${r.iban}`, r.seit]));
}
