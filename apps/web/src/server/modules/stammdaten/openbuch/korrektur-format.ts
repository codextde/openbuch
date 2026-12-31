import { db, type Db, type Tx } from "../../../db/index.ts";
import { korrekturnummern as k } from "../../../db/openbuch/korrekturnummern.ts";

/** Format des eigenen Nummernkreises für Stornos und Korrekturen; null: Sie zählen mit den Rechnungen */
export async function korrekturFormat(q: Db | Tx = db): Promise<string | null> {
  const [zeile] = await q.select({ format: k.format }).from(k);
  return zeile?.format ?? null;
}
