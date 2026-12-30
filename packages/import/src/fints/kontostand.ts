import type { Cents } from "@haben/core";
import type { BankAccount, FinTSClient } from "lib-fints";
import { fintsCents, fintsDay } from "./map.ts";

/** Was die Bank neben dem gebuchten Stand nennt; null, wo sie nichts nennt */
export interface Kontostand {
  gebucht: Cents | null;
  /** Summe der vorgemerkten Umsätze */
  vorgemerkt: Cents | null;
  /** Eingeräumte Kreditlinie */
  kreditlinie: Cents | null;
  verfuegbar: Cents | null;
  /** YYYY-MM-DD */
  tag: string;
}

const cent = (wert: number | undefined): Cents | null => (wert === undefined ? null : fintsCents(wert));

/**
 * Saldenabfrage (HKSAL) für den verfügbaren Betrag. Sie ist nur eine Zugabe zum Abruf der Umsätze: Haben fragt sie nur an, wenn
 * die Bank dafür laut HIPINS keine TAN verlangt, und lässt jede Ablehnung und jeden Fehler weg.
 */
export async function fintsKontostand(client: FinTSClient, konto: BankAccount): Promise<Kontostand | null> {
  const auftrag = client.config.bankingInformation.bpd?.allowedTransactions.find((t) => t.transId === "HKSAL");
  // Ohne Version in den Parametern der Bank (HISALS) begänne lib-fints einen Dialog und bräche ihn ab
  if (!auftrag || auftrag.tanRequired || !client.config.getMaxSupportedTransactionVersion("HKSAL") || !client.canGetAccountBalance(konto)) return null;
  const { success, requiresTan, balance } = await client.getAccountBalance(konto).catch(() => ({ success: false, requiresTan: false, balance: undefined }));
  const tag = fintsDay(balance?.date);
  if (!success || requiresTan || !balance || !tag || (balance.currency && balance.currency !== "EUR")) return null;
  return {
    gebucht: cent(balance.balance),
    vorgemerkt: cent(balance.notedBalance),
    kreditlinie: cent(balance.creditLimit),
    verfuegbar: cent(balance.availableAmount),
    tag,
  };
}
