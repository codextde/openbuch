import { germanDay } from "@haben/core";
import { z } from "zod";
import type { ImportBatch, MovementKind } from "../importvertrag/types.ts";
import { apiBetragInCent } from "../text.ts";
import { type PspOptionen, pspAbfrage } from "./psp-abfrage.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Bewegungen des Mollie-Guthabens (https://docs.mollie.com/reference/list-balance-transactions). `initialAmount` ist der
 * Betrag vor Abzügen, `deductions` das Einbehaltene, `resultAmount` die Summe beider. Lesen darf das ein Zugriffstoken der
 * Organisation mit `balances.read`, nicht der API-Schlüssel eines Website-Profils.
 */

const betrag = z.object({ currency: z.string(), value: z.string() });
const text = z.string().nullish();
const transaktion = z.object({
  id: z.string().min(1),
  type: z.string(),
  resultAmount: betrag,
  initialAmount: betrag,
  deductions: betrag.nullish(),
  deductionDetails: z.object({ reservations: betrag.nullish(), repayments: betrag.nullish() }).nullish(),
  context: z
    .object({
      paymentId: text,
      paymentDescription: text,
      refundId: text,
      refundDescription: text,
      chargebackDescription: text,
      transferId: text,
      settlementId: text,
      invoiceId: text,
    })
    .nullish(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type MollieTransaktion = z.infer<typeof transaktion>;

const seite = z.object({
  _embedded: z.object({ balance_transactions: z.array(transaktion) }),
  _links: z.object({ next: z.object({ href: z.string() }).nullish() }),
});
const guthaben = z.object({ id: z.string().min(1), currency: z.string() });

const JE_SEITE = 250;
/** Schutz vor einer Liste ohne Ende */
const MAX_ZEILEN = 1_000_000;

export function mollieClient(optionen: PspOptionen) {
  const abfrage = pspAbfrage(optionen, {
    name: "Mollie",
    basis: "https://api.mollie.com",
    grund: (a) => z.object({ detail: z.string() }).safeParse(a).data?.detail,
  });
  return {
    guthaben: () => abfrage("/v2/balances/primary", guthaben),
    /** Alle Bewegungen ab `dateFrom`. Mollie filtert nicht nach Tag und nennt die neuesten zuerst */
    async bewegungen(dateFrom: string): Promise<MollieTransaktion[]> {
      const alle: MollieTransaktion[] = [];
      // let: Kennung, bei der die nächste Seite beginnt
      let ab: string | null = null;
      while (alle.length < MAX_ZEILEN) {
        const query = new URLSearchParams({ limit: String(JE_SEITE), ...(ab ? { from: ab } : {}) });
        const { _embedded, _links } = await abfrage(`/v2/balances/primary/transactions?${query}`, seite);
        const liste = _embedded.balance_transactions;
        alle.push(...liste);
        const weiter = _links.next ? new URL(_links.next.href).searchParams.get("from") : null;
        const [erste, letzte] = [liste[0], liste.at(-1)];
        const fertig = letzte && germanDay(new Date(letzte.createdAt)) < dateFrom && erste!.createdAt >= letzte.createdAt;
        if (!weiter || weiter === ab || fertig) break;
        ab = weiter;
      }
      return [...new Map(alle.map((t) => [t.id, t])).values()].filter((t) => germanDay(new Date(t.createdAt)) >= dateFrom);
    },
  };
}
export type MollieClient = ReturnType<typeof mollieClient>;

const ARTEN: Record<string, [MovementKind, string]> = {
  payment: ["payment", "Zahlung"],
  capture: ["payment", "Zahlung"],
  refund: ["refund", "Erstattung"],
  "returned-refund": ["adjustment", "Erstattung zurück"],
  chargeback: ["chargeback", "Rückbelastung"],
  "failed-payment": ["chargeback", "Zahlung geplatzt"],
  "unauthorized-direct-debit": ["chargeback", "Lastschrift zurückgegeben"],
  "chargeback-reversal": ["adjustment", "Rückbelastung aufgehoben"],
  "outgoing-transfer": ["payout", "Auszahlung"],
  "returned-transfer": ["adjustment", "Auszahlung zurück"],
  "canceled-transfer": ["adjustment", "Auszahlung abgebrochen"],
  "canceled-outgoing-transfer": ["adjustment", "Auszahlung abgebrochen"],
  "payment-fee": ["fee", "Zahlung"],
  "failed-payment-fee": ["fee", "geplatzte Zahlung"],
  "bank-charged-failure-fee": ["fee", "Rückgabe durch die Bank"],
  "balance-charge-fee": ["fee", "Mollie"],
  "invoice-compensation": ["fee", "Rechnung von Mollie"],
};

const nichtNull = (b: z.infer<typeof betrag> | null | undefined) => !!b && apiBetragInCent(b.value) !== 0;

/** Ordnet ein, was Haben kennt; Reserven, Darlehen, Aufladungen und fremde Währungen bleiben sichtbar unter `unklar` */
export function mollieBewegungen(liste: readonly MollieTransaktion[], dateTo: string): { bewegungen: PspBewegung[]; unklar: ImportBatch["unsupported"] } {
  const bewegungen: PspBewegung[] = [];
  const unklar: ImportBatch["unsupported"] = [];
  for (const t of liste) {
    const tag = germanDay(new Date(t.createdAt));
    // Kurz nach Mitternacht ist der deutsche Tag dem Fenster voraus; der nächste Abruf holt ihn
    if (tag > dateTo) continue;
    const art = ARTEN[t.type];
    const brutto = apiBetragInCent(t.initialAmount.value);
    const gebuehr = t.deductions ? apiBetragInCent(t.deductions.value) : 0;
    const netto = apiBetragInCent(t.resultAmount.value);
    const grund = !art
      ? `Mollie-Bewegung „${t.type}“ kennt OpenBuch nicht.`
      : t.initialAmount.currency !== "EUR"
        ? `Mollie-Bewegung in ${t.initialAmount.currency}, OpenBuch übernimmt nur Euro.`
        : nichtNull(t.deductionDetails?.reservations) || nichtNull(t.deductionDetails?.repayments)
          ? "Mollie behält hier eine Reserve oder eine Darlehensrate ein. Trag die Bewegung von Hand ein."
          : brutto === null || gebuehr === null || netto === null || brutto + gebuehr !== netto
            ? "Betrag, Abzug und Ergebnis der Mollie-Bewegung passen nicht zusammen."
            : null;
    if (grund) {
      unklar.push({ sourceEventId: t.id, bookingDate: tag, reason: grund });
      continue;
    }
    const [kind, wort] = art!;
    const c = t.context ?? {};
    const beschreibung = c.refundDescription || c.chargebackDescription || c.paymentDescription || c.invoiceId || c.settlementId || "";
    bewegungen.push({
      // Unter der Kennung der Zahlung findet eine Zahlung aus dem Kundenportal ihren Umsatz
      id: t.type === "payment" && c.paymentId ? c.paymentId : t.id,
      kind,
      tag,
      zeit: t.createdAt,
      betrag: brutto!,
      gebuehr: gebuehr!,
      text: [wort, beschreibung, c.paymentId].filter(Boolean).join(" · "),
      referenzen: {
        providerReference: t.id,
        eventCode: t.type,
        ...(kind !== "payment" && c.paymentId ? { relatedEventId: c.paymentId } : {}),
        ...(kind === "payout" && c.settlementId ? { payoutId: c.settlementId } : {}),
      },
    });
  }
  return { bewegungen, unklar };
}
