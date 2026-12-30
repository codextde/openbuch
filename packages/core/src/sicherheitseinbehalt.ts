import { type BasisPoints, type Cents, formatEuro, roundHalfAwayFromZero } from "./money.ts";
import { type OffeneRate, type Ratenplan, summeOffen } from "./ratenzahlung.ts";

/*
 * Sicherheitseinbehalt am Bau: Der Kunde behält einen Teil der Rechnung für Mängelansprüche zurück und zahlt ihn erst nach Ablauf
 * der Frist, oft fünf Jahre (§ 634a Abs. 1 Nr. 2 BGB) oder vier (§ 13 Abs. 4 Nr. 1 VOB/B). Entgelt und Umsatzsteuer der Rechnung
 * bleiben voll stehen (Abschn. 17.1 Abs. 5 UStAE); nur der Teil wird später fällig. Dafür gilt die Rechnung als Zahlung in zwei
 * Raten, die zweite ist der Einbehalt.
 */

export interface Einbehalt {
  /** Satz auf die Rechnungssumme vor Abzug der Abschläge; null = fester Betrag */
  percent: BasisPoints | null;
  amount: Cents;
  /** Tag, an dem der Kunde ihn auszahlt */
  dueDate: string;
}

/** Betrag des Einbehalts. Grundlage ist die ganze Leistung samt Umsatzsteuer; bei § 13b ist das der Nettobetrag (§ 17 Abs. 6 Nr. 1 Satz 2 VOB/B) */
export const einbehaltBetrag = ({ percent, amount }: Pick<Einbehalt, "percent" | "amount">, leistung: Cents): Cents =>
  percent === null ? amount : roundHalfAwayFromZero((leistung * percent) / 10_000);

export interface EinbehaltRechnung {
  variant?: string | null | undefined;
  currency?: string | undefined;
  paymentMethod?: string | undefined;
  factoring?: unknown;
  skonto?: readonly unknown[] | undefined;
  gross: Cents;
  dueDate: string;
}

/** Was gegen den Einbehalt auf dieser Rechnung spricht; null, wenn er passt. `gross` ist, was nach Abzug der Abschläge zu zahlen ist */
export function einbehaltProblem({ amount, dueDate }: Pick<Einbehalt, "amount" | "dueDate">, rechnung: EinbehaltRechnung): string | null {
  if (rechnung.variant === "abschlag") return "Einen Sicherheitseinbehalt trägt die Schlussrechnung, nicht der Abschlag";
  if ((rechnung.currency ?? "EUR") !== "EUR") return "Einen Sicherheitseinbehalt gibt es nur auf Rechnungen in Euro";
  if ((rechnung.paymentMethod ?? "ueberweisung") !== "ueberweisung") return "Mit Sicherheitseinbehalt geht nur die Zahlungsart Überweisung";
  if (rechnung.factoring) return "Eine abgetretene Forderung hat keinen Sicherheitseinbehalt";
  if (rechnung.skonto?.length) return "Skonto und Sicherheitseinbehalt gehen nicht auf derselben Rechnung";
  if (amount <= 0) return "Der Sicherheitseinbehalt braucht einen Betrag über null";
  if (amount > rechnung.gross) return `Der Sicherheitseinbehalt von ${formatEuro(amount)} ist höher als der Zahlbetrag von ${formatEuro(rechnung.gross)}`;
  return dueDate > rechnung.dueDate ? null : "Der Sicherheitseinbehalt wird erst nach der Rechnung fällig";
}

/** Rechnung mit Einbehalt als zwei Raten; `releasedOn` = vorzeitig fällig gestellt, etwa gegen Bürgschaft */
export const einbehaltPlan = (
  { amount, dueDate }: Pick<Einbehalt, "amount" | "dueDate">,
  rechnung: { gross: Cents; issueDate: string; dueDate: string },
  releasedOn: string | null,
): Ratenplan => ({
  agreedOn: rechnung.issueDate,
  calledOn: releasedOn,
  installments: [
    { dueDate: rechnung.dueDate, amount: rechnung.gross - amount },
    { dueDate, amount },
  ],
  einbehalt: true,
});

export interface EinbehaltTeile {
  /** Was der Kunde heute schuldet; der Einbehalt gehört dazu, sobald er fällig ist */
  jetzt: Cents;
  /** Einbehalt, der noch nicht fällig ist; null, wenn er fällig oder bezahlt ist */
  spaeter: { betrag: Cents; faellig: string } | null;
}

/** Der offene Betrag einer Rechnung mit Einbehalt, geteilt nach heute und später; `stand` sind ihre beiden Raten */
export function einbehaltTeile(stand: readonly OffeneRate[], heute: string): EinbehaltTeile {
  const einbehalt = stand.at(-1);
  const spaeter = einbehalt && einbehalt.open > 0 && einbehalt.dueDate > heute ? { betrag: einbehalt.open, faellig: einbehalt.dueDate } : null;
  return { jetzt: summeOffen(stand) - (spaeter?.betrag ?? 0), spaeter };
}
