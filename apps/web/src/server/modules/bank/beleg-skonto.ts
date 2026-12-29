import { lieferantenSkonto, type OpenItem, parseSkontoTerms } from "@haben/core";
import { inArray } from "drizzle-orm";
import { belegKategorieSql } from "../../db/beleg-kategorie.ts";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { documentsMitEntnahme } from "../umsatzsteuer/index.ts";
import type { DocumentPayee } from "./document-payees.ts";
import { skontoMoeglich } from "./skonto-moeglich.ts";

type Beleg = { id: string; gross: number; currency: string; documentDate: string | null };

/**
 * Skonto je noch ganz offenem Beleg für den Abgleich: die Bedingungen am Beleg oder aus der E-Rechnung, sonst darf ein
 * üblicher Satz vermutet werden (vermutetesSkonto). Nur, wo sich das Skonto auch ausbuchen lässt (skontoMoeglich).
 */
export async function belegSkonto(
  belege: readonly Beleg[],
  payees: ReadonlyMap<string, DocumentPayee>,
  q: Db | Tx,
): Promise<Map<string, Pick<OpenItem, "skonto" | "skontoVermutbar">>> {
  const inFrage = belege.filter((b) => b.currency === "EUR" && b.gross > 0);
  if (inFrage.length === 0) return new Map();
  const d = schema.documents;
  const ids = inFrage.map((b) => b.id);
  const [lagen, entnahme, { bundesland }] = await Promise.all([
    q
      .select({ id: d.id, reverseCharge: d.reverseCharge, privateShare: d.privateShare, category: belegKategorieSql(d.id, d.category) })
      .from(d)
      .where(inArray(d.id, ids)),
    documentsMitEntnahme(ids, q),
    loadCompany(q),
  ]);
  const moeglich = new Set(lagen.filter((l) => skontoMoeglich({ ...l, entnahmezeile: entnahme.has(l.id) }).moeglich).map((l) => l.id));
  return new Map(
    inFrage
      .filter((b) => moeglich.has(b.id))
      .map((b) => {
        const stufen = parseSkontoTerms(payees.get(b.id)?.paymentTerms ?? "");
        const skonto = b.documentDate ? lieferantenSkonto(stufen, b.documentDate, b.gross, bundesland) : [];
        return [b.id, stufen.length > 0 ? { skonto } : { skontoVermutbar: true as const }];
      }),
  );
}
