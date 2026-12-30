import { datumDeutsch, formatDecimal } from "@haben/core";
import { kartenkennung } from "../fints/karte.ts";
import type { Kontostand } from "../fints/kontostand.ts";
import { parseDotAmount } from "../text.ts";
import type { EbAccount, EbBalance, EbTransaction } from "./client.ts";

/*
 * Kreditkarten und verfügbarer Betrag über Enable Banking. Eine Karte hat dort keine IBAN, die Bank nennt ihre meist gekürzte
 * Nummer unter `account_id.other` (Schema CPAN) oder die Kontoart CARD (API-Referenz, AccountResource).
 */

interface AndereKennung {
  other?: { identification?: string | null; scheme_name?: string | null } | null;
}

/** „KARTE1234“ aus den letzten vier Ziffern; null, wenn das Konto eine IBAN hat oder keine Karte ist */
export function enableBankingKarte(account: EbAccount): string | null {
  const kennung = account.account_id as (AndereKennung & { iban?: string | null }) | null | undefined;
  if (kennung?.iban) return null;
  const istKarte = (account as { cash_account_type?: unknown }).cash_account_type === "CARD" || kennung?.other?.scheme_name === "CPAN";
  const vier = /(\d{4})\D*$/.exec(kennung?.other?.identification ?? "")?.[1];
  return istKarte && vier ? kartenkennung(vier) : null;
}

/** Kauftag und Betrag in Fremdwährung stehen bei einer Karte nur neben dem Umsatz; ergänzt sie im Verwendungszweck */
export function enableBankingKartenumsatz(t: EbTransaction): EbTransaction {
  const kauf = t.transaction_date;
  const fremd = (t as { exchange_rate?: { instructed_amount?: { amount?: string; currency?: string } | null } | null }).exchange_rate?.instructed_amount;
  const cents = fremd?.amount ? parseDotAmount(fremd.amount) : null;
  const zusatz = [
    kauf && kauf !== t.booking_date ? `Kauf am ${datumDeutsch(kauf)}` : null,
    cents !== null && fremd?.currency && fremd.currency !== "EUR" ? `${fremd.currency} ${formatDecimal(Math.abs(cents))}` : null,
  ].filter((z): z is string => z !== null);
  return zusatz.length === 0 ? t : { ...t, remittance_information: [...(t.remittance_information ?? []), zusatz.join(" · ")] };
}

/** ISO 20022, ExternalBalanceType1Code: gebucht (Tagesende, sonst Zwischenstand) und verfügbar (Zwischenstand, sonst Tagesende) */
const GEBUCHT = ["CLBD", "ITBD"];
const VERFUEGBAR = ["ITAV", "CLAV"];

/** Gebuchter und verfügbarer Betrag aus den Salden; null, wenn die Bank keinen verfügbaren nennt */
export function enableBankingKontostand(balances: readonly EbBalance[], heute: string): Kontostand | null {
  const betrag = (arten: readonly string[]) =>
    arten.map((art) => balances.find((b) => b.balance_type === art && b.balance_amount.currency === "EUR")).find((b) => b !== undefined);
  const verfuegbar = betrag(VERFUEGBAR);
  if (!verfuegbar) return null;
  const gebucht = betrag(GEBUCHT);
  return {
    gebucht: gebucht ? parseDotAmount(gebucht.balance_amount.amount) : null,
    vorgemerkt: null,
    kreditlinie: null,
    verfuegbar: parseDotAmount(verfuegbar.balance_amount.amount),
    tag: verfuegbar.reference_date ?? heute,
  };
}
