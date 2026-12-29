import { sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { webhookUeberfaellig } from "../../../db/openbuch/api.ts";
import { melden, WEBHOOK_ACTOR } from "../../webhooks/index.ts";
import { listInvoices } from "../invoices.ts";

/**
 * Abgleich für rechnung.ueberfaellig: Überfällig wird eine Rechnung, indem ein Tag vergeht, nicht durch eine Aktion. Meldet
 * stündlich jede Rechnung, die in der Liste überfällig ist, einmal je Fälligkeit; bei einer Ratenzahlung also jede verpasste
 * Rate. Die Tabelle merkt sich den Stand auch ohne Abonnenten, damit ein neuer Webhook keine alten Fälle bekommt.
 */
export async function ueberfaelligMelden(heute: string): Promise<number> {
  const faellig = (await listInvoices(heute)).flatMap((r) => (r.listStatus === "ueberfaellig" && r.dueDate ? [{ invoiceId: r.id, dueDate: r.dueDate }] : []));
  if (faellig.length === 0) return 0;
  return withActor(WEBHOOK_ACTOR, async (tx) => {
    const t = webhookUeberfaellig;
    const neu = await tx
      .insert(t)
      .values(faellig)
      .onConflictDoUpdate({
        target: t.invoiceId,
        set: { dueDate: sql`excluded.due_date`, gemeldetAt: sql`now()` },
        setWhere: sql`${t.dueDate} is distinct from excluded.due_date`,
      })
      .returning({ invoiceId: t.invoiceId });
    // Nacheinander: alle Meldungen laufen in derselben Transaktion
    const zustellungen: number[] = [];
    for (const { invoiceId } of neu) zustellungen.push(await melden(tx, "rechnung.ueberfaellig", invoiceId));
    return zustellungen.filter((n) => n > 0).length;
  });
}
