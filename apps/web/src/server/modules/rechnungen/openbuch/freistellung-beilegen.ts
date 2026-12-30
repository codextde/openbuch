import { datumDeutsch } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../../db/index.ts";
import { freistellungAm, listFreistellungen } from "../../stammdaten/index.ts";
import { attachStoredToInvoice, listInvoiceAttachments } from "../attachments.ts";
import { rechnungsangaben } from "../belegangaben.ts";
import type { Invoice } from "../invoices.ts";

/* Freistellungsbescheinigung (§ 48b EStG) an der Rechnung: beim Festschreiben gilt die vom Rechnungstag, nicht die von heute */

export async function freistellungIssues(invoice: Pick<Invoice, "id" | "kind" | "issueDate">, q: Db | Tx): Promise<string[]> {
  if (invoice.kind !== "rechnung" || !(await rechnungsangaben(q, invoice.id)).exemptionNote || (await freistellungAm(invoice.issueDate, q))) return [];
  return [
    `Am ${datumDeutsch(invoice.issueDate)} gilt keine Freistellungsbescheinigung. Hinterleg eine unter Einstellungen › Rechnungen oder nimm den Hinweis von der Rechnung`,
  ];
}

/** Bescheinigung, die beim Festschreiben an die Rechnung kommt, und die Hashes der übrigen, die dann nicht mehr daran hängen */
export async function bescheinigungZurRechnung(q: Db | Tx, invoice: Pick<Invoice, "id" | "kind" | "issueDate">) {
  if (invoice.kind !== "rechnung" || !(await rechnungsangaben(q, invoice.id)).exemptionNote) return null;
  const gueltig = await freistellungAm(invoice.issueDate, q);
  if (!gueltig) return null;
  return { gueltig, andere: (await listFreistellungen(q)).filter((f) => f.sha256 !== gueltig.sha256).map((f) => f.sha256) };
}

/** Hängt die genannte Bescheinigung an, vor dem Statuswechsel. Eine abgelaufene aus der Vorlage einer Kopie geht dabei weg. */
export async function freistellungBeilegen(tx: Tx, invoice: Pick<Invoice, "id" | "kind" | "issueDate">): Promise<void> {
  const bescheinigung = await bescheinigungZurRechnung(tx, invoice);
  if (!bescheinigung) return;
  const { gueltig, andere } = bescheinigung;
  const t = schema.invoiceAttachments;
  if (andere.length > 0) await tx.delete(t).where(and(eq(t.invoiceId, invoice.id), inArray(t.sha256, andere)));
  const vorhanden = await listInvoiceAttachments(invoice.id, tx);
  if (!vorhanden.some((a) => a.sha256 === gueltig.sha256))
    await attachStoredToInvoice(tx, invoice.id, [{ filename: gueltig.filename, sha256: gueltig.sha256, size: gueltig.size }]);
}
