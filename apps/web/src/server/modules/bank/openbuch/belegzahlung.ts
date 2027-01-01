import type { Cents, SepaTransaction } from "@haben/core";

export const IBAN_UNGEPRUEFT =
  "Die IBAN stammt aus einem Zahlungseingang und ist nicht geprüft: im Kontakt bei der Bankverbindung „Ändern“ wählen, prüfen und speichern";

/** Ein Beleg in einer SEPA-Datei: die Überweisung und das abgezogene Skonto */
export interface GeplanteBelegzahlung {
  documentId: string;
  supplierName: string;
  skonto: Cents;
  transaction: SepaTransaction;
}

/** Auswahl eines Belegs; ohne Angabe gilt der offene Betrag, der Verwendungszweck des Belegs und das Datum der Datei */
export interface Belegauswahl {
  documentId: string;
  skonto: boolean;
  betrag?: Cents | undefined;
  zweck?: string | undefined;
  /** Statt des Lieferanten, etwa eine Factoring-Bank */
  empfaenger?: string | undefined;
  ausfuehrung?: string | undefined;
}
