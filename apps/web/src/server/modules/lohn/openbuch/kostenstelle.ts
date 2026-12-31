import type { Tx } from "../../../db/index.ts";
import { listCostCenters } from "../../kostenstellen/index.ts";

/** Meldung, wenn es die Kostenstelle einer Person nicht gibt; leer ist erlaubt */
export async function kostenstelleFehler(tx: Tx, kennung: string): Promise<string | null> {
  if (kennung === "") return null;
  const stelle = (await listCostCenters(tx)).find((k) => k.dimension === "kost1" && k.code === kennung);
  return stelle ? null : `Die Kostenstelle „${kennung}“ gibt es nicht. Leg sie unter Einstellungen › Eigene Konten an.`;
}
