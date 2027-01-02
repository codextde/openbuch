import type { Cents } from "@haben/core";
import { IMPORT_CONTRACT_VERSION, type ImportBatch, type ImportMovement, type MovementKind } from "../importvertrag/types.ts";
import type { ParsedStatement, ParsedTransaction, StatementFormat } from "../types.ts";

/** Eine Bewegung des Guthabens beim Anbieter, schon in Cent und mit deutschem Kalendertag */
export interface PspBewegung {
  id: string;
  /** Woran der Import die Zeile wiedererkennt, wenn der gezeigte Text dafür nicht reicht (`hashPurpose`) */
  merkmal?: string;
  kind: MovementKind;
  tag: string;
  zeit?: string;
  /** Mit Vorzeichen: Eingang ins Guthaben positiv */
  betrag: Cents;
  /** Einbehaltene Gebühr, negativ; 0 ohne */
  gebuehr: Cents;
  text: string;
  /** Kunde, wenn der Anbieter ihn nennt; sonst steht dort der Anbieter */
  name?: string;
  referenzen?: ImportMovement["references"];
}

export type PspLieferung = ReturnType<typeof pspLieferung>;

/** Bewegungen eines Abrufs als Lieferung des Importvertrags und als Auszug; Gebühren als eigene Umsätze wie bei den anderen Anbietern */
export function pspLieferung({
  provider,
  name,
  accountId,
  dateFrom,
  dateTo,
  fetchedAt,
  fetchId = `${provider}-${dateFrom}-${fetchedAt}`,
  bewegungen,
  unklar,
}: {
  provider: "mollie" | "sumup" | "gocardless" | "klarna" | "pleo" | "pliant";
  name: string;
  accountId: string;
  dateFrom: string;
  dateTo: string;
  fetchedAt: string;
  /** Kennung der Lieferung; zwei Abrufe in derselben Sekunde brauchen verschiedene */
  fetchId?: string;
  bewegungen: readonly PspBewegung[];
  unklar: ImportBatch["unsupported"];
}) {
  const movements: ImportMovement[] = [];
  const transactions: ParsedTransaction[] = [];
  const dazu = (b: PspBewegung, component: "main" | "fee", amount: Cents, purpose: string, counterpartyName: string) => {
    movements.push({
      sourceEventId: b.id,
      component,
      kind: b.kind,
      bookingDate: b.tag,
      ...(b.zeit ? { sourceTimestamp: b.zeit } : {}),
      amount,
      currency: "EUR",
      counterpartyName,
      purpose,
      references: b.referenzen ?? { providerReference: b.id },
    });
    transactions.push({
      bookingDate: b.tag,
      amount,
      currency: "EUR",
      counterpartyName,
      purpose,
      ...(b.merkmal ? { hashPurpose: component === "fee" ? `${b.merkmal}#fee` : b.merkmal } : {}),
      type: component === "fee" || b.kind === "fee" ? "Gebühr" : umsatzArt(b.kind),
      bankReference: component === "fee" ? `${b.id}#fee` : b.id,
      index: transactions.length,
    });
  };
  for (const b of bewegungen) {
    // Am Wort „Gebühr“ vorn erkennt der Monatsabgleich die Gebühren
    if (b.betrag !== 0) dazu(b, "main", b.betrag, b.kind === "fee" ? `Gebühr · ${b.text}` : b.text, b.name || name);
    if (b.gebuehr !== 0) dazu(b, "fee", b.gebuehr, `Gebühr · ${b.text}`, name);
  }
  const batch: ImportBatch = {
    contractVersion: IMPORT_CONTRACT_VERSION,
    provider,
    externalAccountId: accountId,
    idempotencyKey: fetchId,
    fetchedAt,
    coverage: { from: dateFrom, to: dateTo },
    part: { fetchId, index: 0, last: true },
    movements,
    balances: [],
    unsupported: unklar,
  };
  const statement: ParsedStatement = {
    format: `${provider}-api` satisfies StatementFormat,
    currency: "EUR",
    periodFrom: dateFrom,
    periodTo: dateTo,
    transactions,
    warnings: [],
  };
  return { batch, statement, eventOf: (t: { bankReference?: string }) => t.bankReference };
}

/** Wie die Art einer Bewegung im Konto heißt */
export const umsatzArt = (kind: MovementKind): string => ART[kind];

const ART: Record<MovementKind, string> = {
  payment: "Zahlung",
  refund: "Erstattung",
  chargeback: "Rückbelastung",
  payout: "Auszahlung",
  fee: "Gebühr",
  adjustment: "Korrektur",
};
