import { datumDeutsch } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../../db/index.ts";
import { freistellungenZur, listFreistellungen } from "../../stammdaten/index.ts";
import { attachStoredToInvoice, listInvoiceAttachments } from "../attachments.ts";
import { rechnungsangaben } from "../belegangaben.ts";
import type { Invoice } from "../invoices.ts";

/*
 * Freistellungsbescheinigung (§ 48b EStG) an der Rechnung. Gelten muss sie, wenn der Kunde zahlt (§ 48 Abs. 2 Satz 1 EStG): Beim
 * Festschreiben kommt die vom Rechnungstag dazu und, wenn sie vor der Fälligkeit abläuft, auch die, die dann gilt.
 */

type Beleg = Pick<Invoice, "id" | "kind" | "issueDate" | "dueDate">;

export async function freistellungIssues(invoice: Beleg, q: Db | Tx): Promise<string[]> {
  if (invoice.kind !== "rechnung" || !(await rechnungsangaben(q, invoice.id)).exemptionNote || (await freistellungenZur(invoice, q)).length > 0) return [];
  return [
    `Am ${datumDeutsch(invoice.issueDate)} gilt keine Freistellungsbescheinigung. Hinterleg eine unter Einstellungen › Rechnungen oder nimm den Hinweis von der Rechnung`,
  ];
}

/** Bescheinigungen, die beim Festschreiben an die Rechnung kommen, und die Hashes der übrigen, die dann nicht mehr daran hängen */
export async function bescheinigungenZurRechnung(q: Db | Tx, invoice: Beleg) {
  if (invoice.kind !== "rechnung" || !(await rechnungsangaben(q, invoice.id)).exemptionNote) return null;
  const gueltig = await freistellungenZur(invoice, q);
  if (gueltig.length === 0) return null;
  const hashes = gueltig.map((f) => f.sha256);
  return { gueltig, andere: (await listFreistellungen(q)).map((f) => f.sha256).filter((sha256) => !hashes.includes(sha256)) };
}

/** Hängt die genannten Bescheinigungen an, vor dem Statuswechsel. Eine abgelaufene, die noch am Entwurf hängt, geht dabei weg. */
export async function freistellungBeilegen(tx: Tx, invoice: Beleg): Promise<void> {
  const bescheinigungen = await bescheinigungenZurRechnung(tx, invoice);
  if (!bescheinigungen) return;
  const { gueltig, andere } = bescheinigungen;
  const t = schema.invoiceAttachments;
  if (andere.length > 0) await tx.delete(t).where(and(eq(t.invoiceId, invoice.id), inArray(t.sha256, andere)));
  const vorhanden = new Set((await listInvoiceAttachments(invoice.id, tx)).map((a) => a.sha256));
  // Anhänge stehen nach ihrem Zeitpunkt; ohne eigenen hätten beide denselben, und die Reihenfolge wäre Zufall
  const jetzt = Date.now();
  const neu = gueltig
    .filter((f) => !vorhanden.has(f.sha256))
    .map(({ filename, sha256, size }, i) => ({ filename, sha256, size, createdAt: new Date(jetzt + i) }));
  if (neu.length > 0) await attachStoredToInvoice(tx, invoice.id, neu);
}
