import { type Cents, germanDay } from "@haben/core";
import { z } from "zod";
import type { MovementKind } from "../importvertrag/types.ts";
import { summeInCent } from "./betrag.ts";
import { endlos, ShopApiError } from "./http.ts";
import { nummerAus } from "./shopify.ts";
import { type ShopifyOptionen, type ShopifyZugang, shopifyHttp } from "./shopify-http.ts";
import type { ShopBewegung } from "./zahlungen.ts";

/*
 * Guthaben von Shopify Payments über die Admin API (`balanceTransactions`): Zahlungen, Erstattungen, Gebühren und Auszahlungen. Braucht
 * `read_shopify_payments_accounts` und `read_shopify_payments_payouts`.
 * https://shopify.dev/docs/api/admin-graphql/latest/objects/ShopifyPaymentsBalanceTransaction
 */

const geld = z.object({ amount: z.string(), currencyCode: z.string() });
const transaktion = z.object({
  id: z.string(),
  type: z.string(),
  test: z.boolean(),
  transactionDate: z.string(),
  amount: geld,
  fee: geld,
  net: geld,
  associatedOrder: z.object({ id: z.string(), name: z.string().nullish() }).nullish(),
  associatedPayout: z.object({ id: z.string().nullish() }).nullish(),
});
export type ShopifyTransaktion = z.output<typeof transaktion>;

const seite = z.object({
  shopifyPaymentsAccount: z
    .object({
      balanceTransactions: z.object({ nodes: z.array(transaktion), pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullish() }) }),
    })
    .nullable(),
});

const ABFRAGE = `query Guthaben($suche: String!, $nach: String) { shopifyPaymentsAccount {
  balanceTransactions(first: 100, after: $nach, sortKey: PROCESSED_AT, query: $suche) {
    nodes { id type test transactionDate amount { amount currencyCode } fee { amount currencyCode } net { amount currencyCode }
      associatedOrder { id name } associatedPayout { id } }
    pageInfo { hasNextPage endCursor } } } }`;

/** Schutz vor einer endlosen Liste; 100 Bewegungen je Seite */
const MAX_GUTHABEN_SEITEN = 1000;

/** Kein Eintrag heißt: OpenBuch ordnet die Art nicht zu, statt sie zu raten */
const ARTEN: Record<string, MovementKind> = {
  CHARGE: "payment",
  SHOP_CASH_CREDIT: "payment",
  REFUND: "refund",
  SHOP_CASH_REFUND_DEBIT: "refund",
  DISPUTE_WITHDRAWAL: "chargeback",
  CHARGEBACK_HOLD: "chargeback",
  DISPUTE_REVERSAL: "adjustment",
  CHARGEBACK_HOLD_RELEASE: "adjustment",
  TRANSFER: "payout",
  TRANSFER_CANCEL: "adjustment",
  TRANSFER_FAILURE: "adjustment",
  TRANSFER_REFUND: "adjustment",
  ADJUSTMENT: "adjustment",
  CHARGE_ADJUSTMENT: "adjustment",
  REFUND_ADJUSTMENT: "adjustment",
  REFUND_FAILURE: "adjustment",
  CHARGEBACK_FEE: "fee",
  CHARGEBACK_FEE_REFUND: "adjustment",
  STRIPE_FEE: "fee",
  BILLING_DEBIT: "fee",
};

export const NICHT_UNTERSTUETZT = "Art nicht unterstützt";

/** Wie im Transaktionsexport („charge · Bestellung #1001“), damit derselbe Umsatz aus Datei und Abruf derselbe bleibt */
export function shopifyBewegung(t: ShopifyTransaktion): ShopBewegung | string {
  const art = ARTEN[t.type];
  if (!art) return `${NICHT_UNTERSTUETZT}: ${t.type}`;
  const [brutto, gebuehr, netto] = [t.amount, t.fee, t.net].map((g) => summeInCent(g.amount)) as [Cents, Cents, Cents];
  if (brutto - gebuehr !== netto) return `Netto ${t.net.amount} passt nicht zu Betrag ${t.amount.amount} und Gebühr ${t.fee.amount}`;
  const bestellung = t.associatedOrder?.name?.trim() ?? "";
  const typ = t.type.toLowerCase();
  const auszahlung = t.associatedPayout?.id ? nummerAus(t.associatedPayout.id) : undefined;
  return {
    id: nummerAus(t.id),
    art,
    datum: germanDay(new Date(t.transactionDate)),
    zeit: t.transactionDate,
    brutto,
    gebuehr,
    waehrung: t.amount.currencyCode,
    gegenpartei: bestellung ? `Bestellung ${bestellung}` : "Shopify Payments",
    zweck: art === "payout" ? `Auszahlung ${auszahlung ?? nummerAus(t.id)}` : [typ, bestellung ? `Bestellung ${bestellung}` : ""].filter(Boolean).join(" · "),
    typ: art === "payout" ? "Auszahlung" : typ,
    ...(t.associatedOrder ? { bestellung: nummerAus(t.associatedOrder.id) } : {}),
    ...(art === "payout" && auszahlung ? { auszahlung } : {}),
  };
}

export function shopifyPaymentsClient(zugang: ShopifyZugang, optionen: ShopifyOptionen = {}) {
  const abfragen = shopifyHttp(zugang, optionen);
  return {
    async konto(): Promise<{ id: string; name: string }> {
      const { shop, shopifyPaymentsAccount } = await abfragen(
        "query Konto { shop { name } shopifyPaymentsAccount { id } }",
        {},
        z.object({ shop: z.object({ name: z.string() }), shopifyPaymentsAccount: z.object({ id: z.string() }).nullable() }),
      );
      if (!shopifyPaymentsAccount) throw new ShopApiError("Dieser Shop nutzt Shopify Payments nicht.", 404);
      return { id: nummerAus(shopifyPaymentsAccount.id), name: shop.name };
    },
    /** Alle Bewegungen, die in den Tagen von `von` bis `bis` in Deutschland gebucht wurden, ohne Testzahlungen */
    async bewegungen(von: string, bis: string): Promise<ShopifyTransaktion[]> {
      // Einen Tag früher und später: Der Filter rechnet in der Zeitzone des Shops
      const tag = (iso: string, plus: number) => new Date(Date.parse(iso) + plus * 86_400_000).toISOString().slice(0, 10);
      const suche = `processed_at:>=${tag(von, -1)} processed_at:<=${tag(bis, 2)}`;
      const gefunden = new Map<string, ShopifyTransaktion>();
      // let: Seitenmarke der nächsten Abfrage
      let nach: string | null = null;
      // let: zählt die Seiten
      for (let nr = 0; ; nr++) {
        if (nr >= MAX_GUTHABEN_SEITEN) throw endlos();
        const { shopifyPaymentsAccount: konto }: z.output<typeof seite> = await abfragen(ABFRAGE, { suche, nach }, seite);
        if (!konto) throw new ShopApiError("Dieser Shop nutzt Shopify Payments nicht mehr.", 404);
        for (const t of konto.balanceTransactions.nodes) gefunden.set(t.id, t);
        nach = konto.balanceTransactions.pageInfo.endCursor ?? null;
        if (!konto.balanceTransactions.pageInfo.hasNextPage || !nach) break;
      }
      return [...gefunden.values()].filter((t) => {
        const datum = germanDay(new Date(t.transactionDate));
        return !t.test && datum >= von && datum <= bis;
      });
    },
  };
}
