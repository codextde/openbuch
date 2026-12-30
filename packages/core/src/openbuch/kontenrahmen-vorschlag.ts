import { type OwnAccountParent, ownAccountParentInfo } from "../elternkonto.ts";
import { ownAccountProblem } from "../own-accounts.ts";
import type { Kontenrahmen } from "../posting.ts";

/** Alle vierstelligen Nummern, zuerst die nach dem Konto der Elternkategorie, dann die davor */
function nahe(basis: number): string[] {
  const nach = Array.from({ length: 9999 - basis }, (_, i) => basis + 1 + i);
  const vor = Array.from({ length: basis }, (_, i) => basis - 1 - i);
  return [...nach, ...vor].map((nummer) => String(nummer).padStart(4, "0"));
}

/** Freie Nummer für ein eigenes Konto im anderen Kontenrahmen, möglichst dicht hinter dem Konto seiner Elternkategorie; null, wenn keine passt */
export function eigenesKontoVorschlag(
  kontenrahmen: Kontenrahmen,
  konto: { name: string; parentCategory: OwnAccountParent },
  belegt: ReadonlySet<string>,
): string | null {
  const eltern = ownAccountParentInfo(konto.parentCategory);
  if (!eltern) return null;
  return nahe(Number(eltern[kontenrahmen])).find((account) => !belegt.has(account) && ownAccountProblem({ ...konto, kontenrahmen, account }) === null) ?? null;
}
