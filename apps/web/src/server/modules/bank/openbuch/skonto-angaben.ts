import { parseSkontoTerms, type BasisPoints, type SkontoTerm } from "@haben/core";
import { and, inArray, isNotNull } from "drizzle-orm";
import { db, type Db, type Tx } from "../../../db/index.ts";
import { belegAngaben } from "../../../db/openbuch/belege.ts";

/** Am Beleg eingetragenes Skonto: Satz und letzter Tag. Papier und PDF nennen es nur im Text */
export interface SkontoAngabe {
  satz: BasisPoints;
  bis: string;
}

export async function skontoAngaben(ids: string[], q: Db | Tx = db): Promise<Map<string, SkontoAngabe>> {
  if (ids.length === 0) return new Map();
  const rows = await q
    .select({ id: belegAngaben.documentId, satz: belegAngaben.skontoSatz, bis: belegAngaben.skontoBis })
    .from(belegAngaben)
    .where(and(inArray(belegAngaben.documentId, ids), isNotNull(belegAngaben.skontoSatz)));
  return new Map(rows.flatMap(({ id, satz, bis }) => (satz !== null && bis !== null ? [[id, { satz, bis }] as const] : [])));
}

const tage = (von: string, bis: string) => Math.round((Date.parse(bis) - Date.parse(von)) / 86_400_000);

/** Skontostufen eines Belegs: das eingetragene Skonto, sonst die Stufen aus den Zahlungsbedingungen der E-Rechnung (BT-20) */
export function skontoStufen(documentDate: string, angabe: SkontoAngabe | undefined, paymentTerms: string | null | undefined): SkontoTerm[] {
  if (angabe) return [{ percent: angabe.satz, days: tage(documentDate, angabe.bis) }];
  return paymentTerms ? parseSkontoTerms(paymentTerms) : [];
}
