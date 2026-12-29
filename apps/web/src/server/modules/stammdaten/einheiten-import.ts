import { FALLBACK_UNIT_CODE } from "@haben/core";
import type { Tx } from "../../db/index.ts";
import { insertUnit } from "./units.ts";

/** Codes nach UN/ECE Rec. 20/21 für Einheiten, die oft in Artikellisten stehen; jede andere zählt in der E-Rechnung als Stück */
const CODES: Record<string, string> = {
  kg: "KGM",
  g: "GRM",
  t: "TNE",
  m: "MTR",
  lfm: "MTR",
  cm: "CMT",
  "m²": "MTK",
  qm: "MTK",
  "m³": "MTQ",
  cbm: "MTQ",
  l: "LTR",
  liter: "LTR",
  minute: "MIN",
  "min.": "MIN",
  woche: "WEE",
  wochen: "WEE",
  jahr: "ANN",
  jahre: "ANN",
  paar: "PR",
  set: "SET",
  satz: "SET",
  palette: "XPX",
  karton: "XCT",
  paket: "XPK",
  rolle: "XRO",
  flasche: "XBO",
  sack: "XSA",
};

const code = (label: string) => CODES[label.toLowerCase()] ?? FALLBACK_UNIT_CODE;

/** Legt die Einheiten an, die der Artikelimport nach der Rückfrage braucht; vor den Artikeln, in derselben Transaktion */
export async function einheitenAnlegen(tx: Tx, labels: readonly string[]): Promise<void> {
  for (const label of labels) await insertUnit(tx, { label, code: code(label) });
}
