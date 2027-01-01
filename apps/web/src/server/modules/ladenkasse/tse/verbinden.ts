import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../../crypto.ts";
import type { ladenkasseTse } from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";
import { fiskalyVerbindung } from "./fiskaly.ts";
import type { FiskalyZugang } from "./fiskaly-http.ts";
import type { TseVerbindung } from "./schnittstelle.ts";

export type TseRow = typeof ladenkasseTse.$inferSelect;

export const versiegle = (zugang: object): Buffer => encrypt(new TextEncoder().encode(JSON.stringify(zugang)));

export function oeffne<T>(row: Pick<TseRow, "ciphertext">): T {
  const text = gespeicherterZugang(row.ciphertext);
  if (text === null) throw new LadenkasseError(ZUGANG_UNLESBAR);
  return JSON.parse(text) as T;
}

/** Verbindung zur TSE dieser Zeile. Ein unlesbarer Zugang ist kein Ausfall der TSE: Dann verkauft die Kasse nicht */
export function verbindungZu(row: TseRow): TseVerbindung {
  if (!("tssId" in row.angaben)) throw new LadenkasseError("Diese TSE kennt OpenBuch nicht.");
  return fiskalyVerbindung(oeffne<FiskalyZugang>(row), row.angaben.tssId);
}
