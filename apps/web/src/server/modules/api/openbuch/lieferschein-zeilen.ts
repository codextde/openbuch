import { sql } from "drizzle-orm";
import { db } from "../../../db/index.ts";

export interface LieferscheinZeile {
  id: string;
  status: "draft" | "final";
  number: string | null;
  issueDate: string;
  contactId: string | null;
  customer: string;
  externalSource: string | null;
  externalId: string | null;
  cancelled: boolean;
}

/** Diese Lieferscheine, Entwürfe und festgeschriebene, ohne ihre Positionen; Reihenfolge beliebig */
export async function lieferscheinZeilen(ids: readonly string[]): Promise<LieferscheinZeile[]> {
  const gesucht = sql`${sql.param([...ids])}::uuid[]`;
  const rows = await db.execute<LieferscheinZeile & Record<string, unknown>>(sql`
    select d.id, 'draft' as status, null as number, d.issue_date::text as "issueDate", coalesce(d.contact_id, a.contact_id) as "contactId",
           coalesce(d.recipient ->> 'name', a.document #>> '{buyer,name}', k.name, '') as customer,
           d.external_source as "externalSource", d.external_id as "externalId", false as cancelled
      from delivery_note_drafts d
      left join order_confirmations a on a.id = d.order_confirmation_id
      left join contacts k on k.id = d.contact_id
     where d.id = any(${gesucht})
    union all
    select f.id, 'final', f.number, f.issue_date::text, f.contact_id, f.document #>> '{buyer,name}', f.external_source, f.external_id,
           exists (select 1 from delivery_note_cancellations c where c.delivery_note_id = f.id)
      from delivery_notes f
     where f.id = any(${gesucht})`);
  return [...rows];
}
