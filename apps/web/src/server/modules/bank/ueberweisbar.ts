import { transferCandidates as alleKandidaten, type TransferCandidate } from "./sepa-transfers.ts";
import { abgebuchte } from "./zahlungsangaben.ts";

/** Offene Belege zum Überweisen, ohne die, die der Lieferant abbucht: Überwiesen wären sie doppelt bezahlt */
export async function transferCandidates(ids?: string[], optionen: { vorab?: boolean } = {}): Promise<TransferCandidate[]> {
  const kandidaten = await alleKandidaten(ids, optionen);
  const abbuchung = await abgebuchte(kandidaten.map((k) => k.documentId));
  return kandidaten.filter((k) => !abbuchung.has(k.documentId));
}
