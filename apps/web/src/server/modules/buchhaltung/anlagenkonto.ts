import { assetAccount, type AssetKind, type AssetMethod, type Kontenrahmen } from "@haben/core";

/** Anlagekonto für eine Buchung im Kontenrahmen `kr`: Nach einem Wechsel trägt die Anlage noch die Nummer des alten (OpenBuch) */
export function anlagenkonto({ kind, method, account }: { kind: AssetKind; method: AssetMethod; account: string }, kr: Kontenrahmen): string {
  const altes = assetAccount(kind, method, kr === "SKR03" ? "SKR04" : "SKR03");
  return account === altes ? assetAccount(kind, method, kr) : account;
}
