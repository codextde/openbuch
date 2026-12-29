import { type BasisPoints, ossGiltAm, ossProbleme, type OssPruefung } from "@haben/core";
import { type Db, db, type Tx } from "../../db/index.ts";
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
