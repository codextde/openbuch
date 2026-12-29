import { db } from "../../../db/index.ts";
import { anlagenStornoIssues } from "../../buchhaltung/index.ts";
import { cancellationIssues, plannedCancellationDate } from "../cancellation.ts";
import type { Document } from "../documents.ts";
import { spaetereZahlungHindernis } from "../spaetere-zahlung.ts";

/** Was heute gegen den Storno eines gebuchten Belegs spricht, auch an seinen Anlagen; leere Liste = stornierbar */
export async function stornoHindernisse(doc: Pick<Document, "id" | "lockedAt" | "lexofficeVoucherId">, heute: string): Promise<string[]> {
  const issues = cancellationIssues(doc);
  if (issues.length > 0) return issues;
  const bezahlt = await spaetereZahlungHindernis(db, doc.id);
  return [...(bezahlt ? [bezahlt] : []), ...(await anlagenStornoIssues(db, doc.id, (await plannedCancellationDate(doc.id, heute)) ?? heute))];
}
