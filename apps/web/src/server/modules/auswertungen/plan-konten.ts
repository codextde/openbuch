import { kostenartOf, PLAN_KOSTENARTEN, resolveOwnAccount, type PlanKostenart } from "@haben/core";
import { db, type Db, type Tx } from "../../db/index.ts";
import { knownAccounts } from "../buchhaltung/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";
import { loadCompany } from "../stammdaten/index.ts";

/* Konten für Positionen des Plans (AU-058): alle mit einer planbaren Kostenart, auch die eigenen */

export interface PlanKonto {
  konto: string;
  name: string;
  kostenart: PlanKostenart;
}

export async function planKonten(q: Db | Tx = db): Promise<PlanKonto[]> {
  const { kontenrahmen } = await loadCompany(q);
  const eltern = await loadOwnAccountParents(kontenrahmen, q);
  return Object.entries(knownAccounts(kontenrahmen))
    .flatMap(([konto, name]) => {
      const kostenart = PLAN_KOSTENARTEN.find((k) => k === kostenartOf(kontenrahmen, resolveOwnAccount(kontenrahmen, konto, eltern)));
      return kostenart ? [{ konto, name, kostenart }] : [];
    })
    .sort((a, b) => a.konto.localeCompare(b.konto));
}
