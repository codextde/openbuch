import { type BasisPoints, ossGiltAm, ossProbleme, type OssPruefung, outgoingTaxIssues } from "@haben/core";
import { land } from "../../../lib/land.ts";
import { type Db, db, type schema, type Tx } from "../../db/index.ts";
import { ladeOssWechsel } from "../stammdaten/index.ts";

/** Was einem Beleg mit der Steuer des Ziellands fehlt (One-Stop-Shop); sonst, ob seine Sätze deutsche sind */
export async function ossIssues(
  beleg: Pick<OssPruefung, "treatment" | "taxDetails" | "leistungstag" | "kunde" | "lieferung" | "currency" | "kleinunternehmer"> & { abschlag?: boolean },
  lines: readonly { taxRate: BasisPoints; kaution?: boolean | null }[],
  q: Db | Tx = db,
): Promise<string[]> {
  const zielland = ossGiltAm(await ladeOssWechsel(q), beleg.leistungstag);
  return ossProbleme({ ...beleg, abschlag: beleg.abschlag ?? false, rates: lines.filter((line) => !line.kaution).map((line) => line.taxRate), zielland });
}

/** Steuerliche Behandlung eines Angebots: Firmenregel und Steuer des Ziellands am Tag des Angebots */
export async function angebotSteuerIssues(
  quote: Pick<typeof schema.quotes.$inferSelect, "taxTreatment" | "taxDetails" | "issueDate" | "deliveryAddress" | "currency">,
  kunde: OssPruefung["kunde"],
  lines: Parameters<typeof ossIssues>[1],
  kleinunternehmer: boolean,
): Promise<string[]> {
  const { taxTreatment: treatment, taxDetails, issueDate: leistungstag, deliveryAddress: lieferung, currency } = quote;
  const oss = await ossIssues({ treatment, taxDetails, leistungstag, kunde, lieferung, currency, kleinunternehmer }, lines);
  return [...outgoingTaxIssues(treatment, taxDetails, kleinunternehmer, land.inland), ...oss];
}
