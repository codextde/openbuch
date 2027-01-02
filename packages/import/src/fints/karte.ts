import { type Cents, datumDeutsch, formatDecimal } from "@haben/core";
import type { BankAccount, CreditCardStatement, CreditCardStatementResponse, FinTSClient } from "lib-fints";
import { normalizeText } from "../text.ts";
import type { ParsedStatement, ParsedTransaction } from "../types.ts";
import { fintsCents, fintsDay } from "./map.ts";
import { antwort, datum, type FintsAntwort, type FintsWeiter } from "./sitzung.ts";
import { mitEingetippterTan } from "./tan-eintippen.ts";

/*
 * Kreditkarten über FinTS: Sie haben keine IBAN, und ihre Umsätze kommen mit eigenen Aufträgen (HKKKU, bei Sparkassen DKKKU).
 * Haben erkennt eine Karte an ihren letzten vier Ziffern und speichert die ganze Nummer nur in den verschlüsselten Bankdaten.
 */

export interface FintsKartenumsaetze {
  umsaetze: CreditCardStatement[];
  /** Offener Betrag der Karte laut Bank, negativ = zu zahlen */
  saldo: { betrag: Cents; tag: string } | null;
}

/** Kennung einer Karte in Haben, wie eine IBAN aus Großbuchstaben und Ziffern */
export const kartenkennung = (letzteVier: string) => `KARTE${letzteVier}`;

export const letzteVier = (konto: Pick<BankAccount, "accountNumber">): string | null => /(\d{4})\D*$/.exec(konto.accountNumber ?? "")?.[1] ?? null;

/** Karten in Euro ohne IBAN, für die die Bank Umsätze herausgibt; zwei mit gleicher Endung kann Haben nicht unterscheiden */
export function fintsKarten(client: FinTSClient): BankAccount[] {
  const karten = (client.config.bankingInformation.upd?.bankAccounts ?? []).filter(
    (k) => !k.iban && letzteVier(k) && (!k.currency || k.currency.toUpperCase() === "EUR") && client.canGetCreditCardStatements(k),
  );
  return karten.filter((k) => karten.filter((a) => letzteVier(a) === letzteVier(k)).length === 1);
}

export async function fintsKartenumsaetze(
  client: FinTSClient,
  konto: BankAccount,
  von: string,
  bis: string,
  weiter?: FintsWeiter,
): Promise<FintsAntwort<FintsKartenumsaetze>> {
  const response = weiter
    ? await mitEingetippterTan(client, weiter.tan, () => client.getCreditCardStatementsWithTan(weiter.referenz, weiter.tan))
    : await client.getCreditCardStatements(konto, datum(von), datum(bis));
  return antwort(client, response, () => {
    // lib-fints gibt den Typ der Kontoumsätze an; die Einträge sind die der Karte, dazu der Saldo aus HIKKU bzw. DIKKU
    const { statements = [], balance } = response as unknown as CreditCardStatementResponse;
    const betrag = balance && (!balance.currency || balance.currency === "EUR") ? fintsCents(balance.balance) : null;
    const tag = fintsDay(balance?.date);
    return { umsaetze: statements, saldo: betrag !== null && tag ? { betrag, tag } : null };
  });
}

/** Fremdwährung im Text: Der Beleg nennt diesen Betrag, der Umsatz nur den in Euro */
function fremdbetrag(t: CreditCardStatement): string {
  const betrag = t.originalAmount === undefined ? null : fintsCents(t.originalAmount);
  if (!betrag || !t.originalCurrency || t.originalCurrency === "EUR") return "";
  const kurs = t.exchangeRate && t.exchangeRate !== 1 ? ` zum Kurs ${String(t.exchangeRate).replace(".", ",")}` : "";
  return `${t.originalCurrency} ${formatDecimal(Math.abs(betrag))}${kurs}`;
}

function kartenumsatz(t: CreditCardStatement, index: number): ParsedTransaction | null {
  const amount = fintsCents(t.amount);
  // Tag des Kaufs; die Bank bucht ihn oft erst Tage später
  const bookingDate = fintsDay(t.receiptDate) ?? fintsDay(t.transactionDate);
  if (amount === null || !bookingDate || (t.currency && t.currency !== "EUR")) return null;
  return {
    bookingDate,
    valueDate: fintsDay(t.valueDate),
    currency: "EUR",
    amount,
    purpose: normalizeText([t.purpose, fremdbetrag(t)].filter(Boolean).join(" · ")),
    counterpartyName: normalizeText(t.remoteName),
    bankReference: normalizeText(t.reference) || undefined,
    index,
  };
}

/**
 * Kartenumsätze als Auszug wie aus einer Datei; Buchungstag ist der Tag des Kaufs. Käufe vor `nichtVor`, dem ersten Tag des
 * Kontos, stehen in der alten Buchhaltung: Sie fallen weg, auch wenn die Bank sie erst danach bucht, und stehen als Zahl in `beforeStart`.
 * Mit `nachBuchung` gilt dafür der Buchungstag der Bank: Folgt der erste Tag aus einer Datei, fehlt ihr ein Kauf, den die Bank erst danach bucht.
 */
export function kartenauszug(input: {
  name: string;
  umsaetze: CreditCardStatement[];
  dateFrom: string;
  dateTo: string;
  nichtVor?: string;
  nachBuchung?: boolean;
}): ParsedStatement & { beforeStart: number } {
  const alle = input.umsaetze.map((u, index) => ({ t: kartenumsatz(u, index), gebucht: fintsDay(u.transactionDate) }));
  const tag = (t: ParsedTransaction, gebucht: string | null | undefined) => (input.nachBuchung && gebucht) || t.bookingDate;
  const gelesen = alle.flatMap(({ t, gebucht }) => (!t || !input.nichtVor || tag(t, gebucht) >= input.nichtVor ? [t] : []));
  const transactions = gelesen
    .filter((t): t is ParsedTransaction => t !== null)
    .map((t, order) => ({ t, order }))
    .sort((a, b) => a.t.bookingDate.localeCompare(b.t.bookingDate) || a.order - b.order)
    .map(({ t }, index) => ({ ...t, index }));
  const erster = transactions[0]?.bookingDate;
  const fehlen = gelesen.length - transactions.length;
  return {
    beforeStart: alle.length - gelesen.length,
    format: "fints",
    accountName: input.name,
    currency: "EUR",
    // Ein Kauf vor dem Zeitraum kann darin erst gebucht sein
    periodFrom: erster && erster < input.dateFrom ? erster : input.dateFrom,
    periodTo: input.dateTo,
    transactions,
    warnings: fehlen > 0 ? [`${fehlen} Kartenumsätze ohne gültiges Datum oder Betrag übersprungen (${datumDeutsch(input.dateTo)}).`] : [],
  };
}
