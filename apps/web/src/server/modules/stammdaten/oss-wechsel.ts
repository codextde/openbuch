import type { OssWechsel } from "@haben/core";
import { asc } from "drizzle-orm";
import { type Db, db, type Tx } from "../../db/index.ts";
import { ossWechsel } from "../../db/openbuch/oss.ts";

/** Ab wann die Steuer des Ziellands gilt (One-Stop-Shop); eingestellt wird das im Modul oss */
export async function ladeOssWechsel(q: Db | Tx = db): Promise<OssWechsel[]> {
  return q.select({ ab: ossWechsel.ab, verfahren: ossWechsel.verfahren, grund: ossWechsel.grund }).from(ossWechsel).orderBy(asc(ossWechsel.ab));
}
