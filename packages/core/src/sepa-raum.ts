import type { SepaAddress } from "./sepa.ts";
import { compactIban, isEwrIban, isValidBic, isValidIban } from "./sepa-text.ts";

/**
 * SEPA-Länder außerhalb des Europäischen Wirtschaftsraums mit ihrem Ländercode in der IBAN: EPC409-09 Version 8.0 vom
 * 24.12.2025, Abschnitt 5 (https://www.epc-cep.eu). Guernsey, Jersey und die Isle of Man führen GB, Saint-Pierre-et-Miquelon FR.
 *
 * Dorthin braucht eine Überweisung mehr als die IBAN: die Anschrift des Zahlers (SCT Rulebook 2025 Version 1.0, AT-P005,
 * Pflicht zwischen den Banken; Art. 4 Abs. 1 VO (EU) 2023/1113) und auf Verlangen der Bank die BIC des Empfängers (AT-C002).
 * Ob die Bank sie verlangt, sieht man vorher nicht; deshalb fragt Haben immer danach.
 */
export const SEPA_AUSSERHALB_EWR: Readonly<Record<string, string>> = {
  AD: "Andorra",
  AL: "Albanien",
  CH: "Schweiz",
  GB: "Vereinigtes Königreich",
  GI: "Gibraltar",
  MC: "Monaco",
  MD: "Moldau",
  ME: "Montenegro",
  MK: "Nordmazedonien",
  RS: "Serbien",
  SM: "San Marino",
  VA: "Vatikanstadt",
};

/** IBAN aus einem Land, in das eine SEPA-Überweisung geht */
export const isSepaIban = (iban: string): boolean => isEwrIban(iban) || compactIban(iban).slice(0, 2) in SEPA_AUSSERHALB_EWR;

/**
 * Warum eine Überweisung an dieses Konto nicht als SEPA-Datei geht; null, wenn sie geht. Eine ungültige IBAN meldet die
 * Prüfung der Prüfziffer, nicht diese.
 */
export function sepaZielProblem(ziel: { iban: string; bic?: string | null | undefined }, anschrift: SepaAddress | undefined): string | null {
  if (!isValidIban(ziel.iban) || isEwrIban(ziel.iban)) return null;
  const iban = compactIban(ziel.iban);
  const land = SEPA_AUSSERHALB_EWR[iban.slice(0, 2)];
  if (!land) return `IBAN ${iban} liegt außerhalb des SEPA-Raums: bitte direkt im Online-Banking überweisen`;
  if (!ziel.bic || !isValidBic(ziel.bic)) return `${land} liegt außerhalb des EWR, dafür braucht die Überweisung die BIC des Empfängers`;
  if (!anschrift || anschrift.ort.trim() === "" || !/^[A-Za-z]{2}$/.test(anschrift.land.trim()))
    return `${land} liegt außerhalb des EWR, dafür braucht die Überweisung deine Anschrift: Ort und Land in den Firmendaten eintragen`;
  return null;
}
