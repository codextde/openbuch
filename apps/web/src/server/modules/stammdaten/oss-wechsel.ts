import { type OssEintrag, type OssRegistrierung, type OssWechsel, ossWirksam } from "@haben/core";
import { asc } from "drizzle-orm";
import { type Db, db, type Tx } from "../../db/index.ts";
import { ossRegistrierungen, ossWechsel } from "../../db/openbuch/oss.ts";

/** Eingetragene Wechsel und Anmeldungen beim BZSt (One-Stop-Shop); eingestellt wird das im Modul oss */
export async function ladeOssEinstellung(q: Db | Tx = db): Promise<{ eintraege: OssEintrag[]; registrierungen: (OssRegistrierung & { id: string })[] }> {
  const w = ossWechsel;
  const r = ossRegistrierungen;
  return {
    eintraege: await q.select({ ab: w.ab, verfahren: w.verfahren, grund: w.grund }).from(w).orderBy(asc(w.ab)),
    registrierungen: await q.select({ id: r.id, von: r.von, bis: r.bis }).from(r).orderBy(asc(r.von)),
  };
}

/** Ab wann die Steuer des Ziellands gilt, nach den Einträgen und seit 2027 auch nach der Anmeldung */
export async function ladeOssWechsel(q: Db | Tx = db): Promise<OssWechsel[]> {
  const { eintraege, registrierungen } = await ladeOssEinstellung(q);
  return ossWirksam(eintraege, registrierungen);
}
