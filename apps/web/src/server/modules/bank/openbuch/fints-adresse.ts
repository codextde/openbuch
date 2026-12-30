import { type FintsBankdaten, fintsAdressenwache } from "@haben/import";
import { env } from "../../../env.ts";
import { hostAufgeloest, hostOf } from "../../../oeffentliche-adresse.ts";
import { BankError } from "../bank-error.ts";

/*
 * Wohin OpenBuch über FinTS schreibt: nur https und nur ins öffentliche Netz. Sonst erreichte jeder, der eine Bank verbinden
 * darf, über den Server auch dessen internes Netz. Die nachgebaute Bank der Tests läuft auf dem eigenen Rechner; sie ist nur
 * mit FINTS_LOKALE_TESTBANK erlaubt.
 */

const LOKAL = new Set(["127.0.0.1", "localhost", "::1"]);

/** Form der Adresse, ohne DNS: für das Formular */
export function fintsAdresseErlaubt(adresse: string, lokaleTestbank = env().FINTS_LOKALE_TESTBANK): boolean {
  if (!URL.canParse(adresse)) return false;
  const url = new URL(adresse);
  if (url.username || url.password) return false;
  return url.protocol === "https:" || (lokaleTestbank && url.protocol === "http:" && LOKAL.has(hostOf(url)));
}

/** Wirft, wenn die Adresse keine öffentliche ist; der Name wird dafür aufgelöst */
export async function fintsAdressePruefen(adresse: string, lokaleTestbank = env().FINTS_LOKALE_TESTBANK): Promise<void> {
  if (!fintsAdresseErlaubt(adresse, lokaleTestbank)) throw new BankError("Die FinTS-Adresse der Bank beginnt mit https://.");
  const host = hostOf(new URL(adresse));
  if (lokaleTestbank && LOKAL.has(host)) return;
  if ((await hostAufgeloest(host)) !== "oeffentlich") throw new BankError("Die FinTS-Adresse ist nicht öffentlich erreichbar. Prüfe sie bei deiner Bank.");
}

// Vor jeder Nachricht: Die Bank nennt ihre Adresse in den Bankparametern auch selbst, und ein Name kann später woanders hinzeigen
fintsAdressenwache(fintsAdressePruefen);

/** Der Server, an den die PIN geht: die Adresse aus den Bankparametern gilt vor der eingetragenen */
export function fintsHost(url: string, bankdaten?: FintsBankdaten): string {
  const adresse = bankdaten?.bpd?.url ?? url;
  return URL.canParse(adresse) ? new URL(adresse).host : adresse;
}
