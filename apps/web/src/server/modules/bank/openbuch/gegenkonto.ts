import { ACCOUNTS, isEinzelunternehmen, type Kontenrahmen, type Rechtsform } from "@haben/core";
import { BAUABZUGSKONTO, VERRECHNUNGSKONTO } from "../../../db/openbuch/konten-ohne-geld.ts";

/**
 * Wohin die Zeile „Bank“ bei einem Konto ohne Geld bucht (ohne-geld.ts): Verrechnungen aufs Verrechnungskonto, Bauabzugsteuer als
 * Forderung an das Finanzamt. Im Einzelunternehmen zahlt sie die eigene Einkommensteuer an (§ 48c EStG) und ist wie andere private
 * Konten eine Privatentnahme (privatKontoPosting); dafür und bei jedem anderen Konto null.
 */
export function gegenkontoOhneGeld(bankAccountId: string, { kontenrahmen, rechtsform }: { kontenrahmen: Kontenrahmen; rechtsform: Rechtsform }): string | null {
  const { verrechnung, bauabzug } = ACCOUNTS[kontenrahmen];
  if (bankAccountId === VERRECHNUNGSKONTO) return verrechnung;
  return bankAccountId === BAUABZUGSKONTO && !isEinzelunternehmen(rechtsform) ? bauabzug : null;
}
