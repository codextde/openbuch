import { ACCOUNTS, type Kontenrahmen } from "../kontenplan.ts";
import { type Cents, formatEuro } from "../money.ts";
import { side, type PostingLine } from "../posting.ts";
import { openbuchKonto } from "./konten.ts";

/*
 * Sonstige Posten (docs/sonstige-posten.md): was außerhalb von Rechnungen und Belegen offen ist. Der Bestand zählt wie das Geld auf dem
 * Bankkonto: Ein Eingang erhöht ihn, ein Ausgang mindert ihn. Positiv schuldet der Betrieb den Betrag, negativ bekommt er ihn.
 */

export const POSTEN_ARTEN = {
  reisekosten: { label: "Reisekosten an Mitarbeiter", seite: "verbindlichkeit" },
} as const satisfies Record<string, { label: string; seite: "verbindlichkeit" | "forderung" }>;

export type PostenArt = keyof typeof POSTEN_ARTEN;

export const POSTEN_ART_KEYS = Object.keys(POSTEN_ARTEN) as [PostenArt, ...PostenArt[]];

export const POSTEN_TEILE = ["kapital", "zins"] as const;

export type PostenTeil = (typeof POSTEN_TEILE)[number];

export interface PostenKontierung {
  art: PostenArt;
}

/** Konto, auf dem der Posten steht */
export function postenKonto({ art }: PostenKontierung, kontenrahmen: Kontenrahmen): string {
  return { reisekosten: openbuchKonto("reiseVerbindlichkeit", kontenrahmen) }[art];
}

/** Bankumsatz auf den Posten, Betrag wie auf dem Konto (Ausgang negativ) */
export function postenBankPosting(posten: PostenKontierung, amount: Cents, kontenrahmen: Kontenrahmen, _teil: PostenTeil = "kapital"): PostingLine[] {
  return [side(ACCOUNTS[kontenrahmen].bank, amount, true, null), side(postenKonto(posten, kontenrahmen), amount, false, null)];
}

/** Wie `postenBankPosting`, bar aus der Kasse oder in sie */
export function postenKassePosting(posten: PostenKontierung, amount: Cents, kontenrahmen: Kontenrahmen, teil: PostenTeil = "kapital"): PostingLine[] {
  const { bank, kasse } = ACCOUNTS[kontenrahmen];
  return postenBankPosting(posten, amount, kontenrahmen, teil).map((line) => (line.account === bank ? { ...line, account: kasse } : line));
}

/** Beleg, den jemand über den Posten bezahlt hat, etwa auf der Reise ausgelegt: Verbindlichkeiten an das Konto des Postens */
export function belegUeberPostenPosting(posten: PostenKontierung, betrag: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  return [side(ACCOUNTS[kontenrahmen].verbindlichkeiten, betrag, true, null), side(postenKonto(posten, kontenrahmen), betrag, false, null)];
}

/** Warum ein Eingang (+) oder Ausgang (−) nicht zum Bestand passt; null = geht */
export function postenBewegungFehler(art: PostenArt, _teil: PostenTeil, amount: Cents, bestand: Cents): string | null {
  if (amount === 0) return "Der Betrag fehlt.";
  // Reisekosten entstehen nur mit der gebuchten Reise; die Zahlung tilgt sie höchstens
  if (art === "reisekosten" && (Math.sign(amount) === Math.sign(bestand) || Math.abs(amount) > Math.abs(bestand)))
    return bestand === 0 ? "Es ist nichts mehr offen." : `Offen sind ${formatEuro(Math.abs(bestand))}.`;
  return null;
}
