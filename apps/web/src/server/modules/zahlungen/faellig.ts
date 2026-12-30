import { type FaelligeZahlung, faelligeZahlungen as faelligeBelege, type TransferCandidate } from "../bank/index.ts";
import { ueberweisungenJeBeleg } from "./posten.ts";

/**
 * Ohne das, was als Datei oder Auftrag hinausging und noch keinem Umsatz zugeordnet ist, samt abgezogenem Skonto. Nicht
 * Ausgeführtes und der Rest nach einem Teilbetrag stehen wieder an.
 */
async function nochZuZahlen(belege: TransferCandidate[]): Promise<TransferCandidate[]> {
  const posten = await ueberweisungenJeBeleg(belege.map((c) => ({ id: c.documentId, iban: c.iban })));
  return belege.map((c) => {
    const angewiesen = (posten.get(c.documentId) ?? []).filter((p) => p.stand !== "nicht_ausgefuehrt" && !p.zugeordnet);
    const aufDemWeg = angewiesen.reduce((summe, p) => summe + p.betrag + p.skonto, 0);
    // Skonto gilt nur auf die ganze Rechnung, nicht auf den Rest
    return aufDemWeg > 0 ? { ...c, zahlbetrag: Math.max(0, c.zahlbetrag - aufDemWeg), skontoTerms: [] } : c;
  });
}

/** Belege, die bald zu überweisen sind, für die Übersicht und die Fristen-Mail */
export const faelligeZahlungen = (heute: string): Promise<FaelligeZahlung[]> => faelligeBelege(heute, nochZuZahlen);
