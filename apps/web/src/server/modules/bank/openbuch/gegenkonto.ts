import {
  ACCOUNTS,
  BAUABZUG_KONTO,
  isEinzelunternehmen,
  type Cents,
  type Kontenrahmen,
  type PostingLine,
  privatKontoPosting,
  type Rechtsform,
} from "@haben/core";
import { BAUABZUGSKONTO, VERRECHNUNGSKONTO } from "../../../db/openbuch/konten-ohne-geld.ts";

type Konto = { bankAccountId: string; purpose: string };
type Firma = { kontenrahmen: Kontenrahmen; rechtsform: Rechtsform };

/**
 * Wohin die Zeile „Bank“ bei einem Konto ohne Geld bucht (ohne-geld.ts): Verrechnungen aufs Verrechnungskonto, Bauabzugsteuer als
 * Forderung an das Finanzamt. Im Einzelunternehmen zahlt sie die eigene Einkommensteuer an (§ 48c EStG) und ist wie andere private
 * Konten eine Privatentnahme; dafür und bei jedem anderen Konto null.
 */
function gegenkonto({ bankAccountId }: Konto, { kontenrahmen, rechtsform }: Firma): string | null {
  if (bankAccountId === VERRECHNUNGSKONTO) return ACCOUNTS[kontenrahmen].verrechnung;
  return bankAccountId === BAUABZUGSKONTO && !isEinzelunternehmen(rechtsform) ? BAUABZUG_KONTO[kontenrahmen] : null;
}

/** Verrechnung und Bauabzugsteuer sind nicht privat, auch wenn ihr Konto so geführt wird */
export const istPrivatkonto = (bank: Konto, firma: Firma): boolean => bank.purpose === "privat" && !gegenkonto(bank, firma);

export function ohneBankkonto(lines: PostingLine[], amount: Cents, bank: Konto, firma: Firma): PostingLine[] {
  const konto = gegenkonto(bank, firma);
  if (!konto) return privatKontoPosting(lines, amount, firma.kontenrahmen, firma.rechtsform);
  return lines.map((line) => (line.account === ACCOUNTS[firma.kontenrahmen].bank ? { ...line, account: konto } : line));
}
