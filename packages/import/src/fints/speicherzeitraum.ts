import type { FinTSClient } from "lib-fints";
import { UMSATZABRUF } from "./tan-schritt.ts";

/** So viele Tage zurück gibt die Bank Umsätze heraus (HIKAZS, HICAZS), im Zweifel die kürzere Angabe; null, wenn sie nichts dazu sagt */
export function fintsSpeichertage(client: FinTSClient): number | null {
  const tage = (client.config.bankingInformation.bpd?.allowedTransactions ?? []).flatMap(({ transId, params }) => {
    const { maxDays } = (params ?? {}) as { maxDays?: number };
    return UMSATZABRUF.has(transId) && maxDays ? [maxDays] : [];
  });
  return tage.length > 0 ? Math.min(...tage) : null;
}
