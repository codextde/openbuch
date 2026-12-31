import { z } from "zod";
import { anGesamtbetrag, erstattungTeile, summeInCent, tagAus } from "./betrag.ts";
import { endlos, MAX_SEITEN, ShopApiError } from "./http.ts";
import { type ShopifyOptionen, type ShopifyZugang, shopifyHttp } from "./shopify-http.ts";
import type { ShopAnschrift, ShopBestellung, ShopClient, ShopPosition } from "./types.ts";

/*
 * Bestellungen aus Shopify über die GraphQL Admin API, nur lesend. Die App braucht `read_orders`, für Bestellungen, die älter als
 * 60 Tage sind, dazu `read_all_orders`. Gerechnet wird in der Währung des Shops (`shopMoney`).
 */

const geld = z.object({ shopMoney: z.object({ amount: z.string() }) }).transform((g) => g.shopMoney.amount);
const text = z
  .string()
  .nullish()
  .transform((wert) => wert?.trim() ?? "");
const steuern = z.array(z.object({ ratePercentage: z.number().nullish(), priceSet: geld }));
const rabatte = z.array(z.object({ allocatedAmountSet: geld }));

const anschrift = z
  .object({ name: text, company: text, address1: text, address2: text, zip: text, city: text, countryCodeV2: text })
  .nullish()
  .transform((a): ShopAnschrift | null =>
    a ? { name: a.name, firma: a.company, strasse: a.address1, zusatz: a.address2, plz: a.zip, ort: a.city, land: a.countryCodeV2.toUpperCase() } : null,
  );

const artikel = z.object({
  id: z.string(),
  name: text,
  sku: text,
  quantity: z.number(),
  isGiftCard: z.boolean(),
  requiresShipping: z.boolean(),
  originalTotalSet: geld,
  discountAllocations: rabatte,
  taxLines: steuern,
});
const versand = z.object({
  id: z.string().nullish(),
  title: text,
  isRemoved: z.boolean(),
  originalPriceSet: geld,
  discountAllocations: rabatte,
  taxLines: steuern,
});
const nodes = <T extends z.ZodType>(item: T) => z.object({ nodes: z.array(item) });

const bestellung = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  cancelledAt: z.string().nullish(),
  test: z.boolean(),
  currencyCode: z.string(),
  taxesIncluded: z.boolean(),
  displayFinancialStatus: z.string().nullish(),
  displayFulfillmentStatus: z.string().nullish(),
  email: text,
  totalPriceSet: geld,
  billingAddress: anschrift,
  shippingAddress: anschrift,
  customAttributes: z.array(z.object({ key: z.string(), value: text })),
  fulfillments: z.array(z.object({ createdAt: z.string(), status: z.string() })),
  transactions: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      status: z.string(),
      gateway: text,
      amountSet: geld,
      formattedGateway: text,
      processedAt: z.string().nullish(),
      paymentId: text,
    }),
  ),
  shippingLines: nodes(versand),
  refunds: z.array(
    z.object({
      id: z.string(),
      createdAt: z.string().nullish(),
      note: text,
      totalRefundedSet: geld,
      refundLineItems: nodes(z.object({ subtotalSet: geld, totalTaxSet: geld, lineItem: z.object({ id: z.string() }) })),
      refundShippingLines: nodes(z.object({ subtotalAmountSet: geld, taxAmountSet: geld, shippingLine: z.object({ id: z.string().nullish() }).nullish() })),
    }),
  ),
  lineItems: nodes(artikel).extend({ pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullish() }) }),
});
type Bestellung = z.output<typeof bestellung>;

const ANSCHRIFT = "{ name company address1 address2 zip city countryCodeV2 }";
const GELD = "{ shopMoney { amount } }";
const STEUERN = `taxLines { ratePercentage priceSet ${GELD} } discountAllocations { allocatedAmountSet ${GELD} }`;
const ARTIKEL = `lineItems(first: 50, after: $nach) { nodes { id name sku quantity isGiftCard requiresShipping originalTotalSet ${GELD} ${STEUERN} } pageInfo { hasNextPage endCursor } }`;
const BESTELLUNG = `query Bestellung($id: ID!, $nach: String) { order(id: $id) {
  id name createdAt updatedAt cancelledAt test currencyCode taxesIncluded displayFinancialStatus displayFulfillmentStatus email
  totalPriceSet ${GELD} billingAddress ${ANSCHRIFT} shippingAddress ${ANSCHRIFT} customAttributes { key value }
  fulfillments(first: 50) { createdAt status }
  transactions(first: 50) { id kind status gateway amountSet ${GELD} formattedGateway processedAt paymentId }
  shippingLines(first: 20) { nodes { id title isRemoved originalPriceSet ${GELD} ${STEUERN} } }
  refunds(first: 50) { id createdAt note totalRefundedSet ${GELD}
    refundLineItems(first: 100) { nodes { subtotalSet ${GELD} totalTaxSet ${GELD} lineItem { id } } }
    refundShippingLines(first: 20) { nodes { subtotalAmountSet ${GELD} taxAmountSet ${GELD} shippingLine { id } } } }
  ${ARTIKEL} } }`;
const WEITERE_ARTIKEL = `query Artikel($id: ID!, $nach: String) { order(id: $id) { ${ARTIKEL} } }`;
const LISTE = `query Bestellungen($suche: String!, $nach: String) { orders(first: 50, after: $nach, sortKey: UPDATED_AT, query: $suche) {
  nodes { id updatedAt } pageInfo { hasNextPage endCursor } } }`;

/** Kundendaten gibt Shopify einer eigenen App je nach Tarif erst nach Freigabe („Protected customer data“) */
const KUNDENDATEN = ["email", "billingAddress", "shippingAddress"];
const BEZAHLT = new Set(["PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);
/** „gift_card“ und das Guthaben des Kunden im Shop: Beides ist schon früher bezahlt und kommt nie über Shopify Payments */
const GUTSCHEIN = /gift_?card|store_?credit/i;
const UST_ID = /^(ust[-_ ]?id(nr)?\.?|vat([-_ ]?(id|number|no))?\.?|umsatzsteuer[-_ ]?id)$/i;

/** Betrag einer Zeile nach Rabatten und mit Steuer; `minus` sind die Rabatte */
const minus = (betrag: string): string => (betrag.startsWith("-") ? betrag.slice(1) : `-${betrag}`);

function positionAus(
  art: ShopPosition["art"],
  z: { id: string; bezeichnung: string; sku: string; menge: number; betrag: string; versand: boolean } & Pick<
    z.output<typeof artikel>,
    "taxLines" | "discountAllocations"
  >,
  mitSteuer: boolean,
): ShopPosition {
  const steuer = summeInCent(...z.taxLines.map((t) => t.priceSet));
  const belegt = z.taxLines.filter((t) => summeInCent(t.priceSet) !== 0);
  const brutto = summeInCent(
    z.betrag,
    ...z.discountAllocations.map((r) => minus(r.allocatedAmountSet)),
    ...(mitSteuer ? [] : z.taxLines.map((t) => t.priceSet)),
  );
  // Zwei Steuern auf einer Zeile gibt es in der EU nicht; dann bleibt der Satz offen
  const satz =
    belegt.length === 0 ? 0 : belegt.length === 1 && typeof belegt[0]!.ratePercentage === "number" ? Math.round(belegt[0]!.ratePercentage * 100) : null;
  return { id: z.id, art, bezeichnung: z.bezeichnung, artikelnummer: z.sku, menge: z.menge, brutto, steuer, satz, versand: z.versand };
}

function positionenAus(b: Bestellung): ShopPosition[] {
  const waren = b.lineItems.nodes.map((l) =>
    positionAus(
      l.isGiftCard ? "gutschein" : "artikel",
      { ...l, bezeichnung: l.name, menge: l.quantity, betrag: l.originalTotalSet, versand: l.requiresShipping },
      b.taxesIncluded,
    ),
  );
  const porto = b.shippingLines.nodes
    .filter((v) => !v.isRemoved)
    .map((v, i) =>
      positionAus(
        "versand",
        { ...v, id: v.id ?? `versand-${i}`, bezeichnung: v.title || "Versand", sku: "", menge: 1, betrag: v.originalPriceSet, versand: true },
        b.taxesIncluded,
      ),
    )
    .filter((p) => p.brutto !== 0);
  return anGesamtbetrag([...waren, ...porto], summeInCent(b.totalPriceSet));
}

function erstattungenAus(b: Bestellung, positionen: ShopPosition[]) {
  const satzVon = (id: string | null | undefined) => positionen.find((p) => p.id === id)?.satz ?? null;
  const portosatz = positionen.find((p) => p.art === "versand")?.satz ?? null;
  const teil = (betrag: string, steuer: string) => summeInCent(betrag, ...(b.taxesIncluded ? [] : [steuer]));
  return b.refunds
    .map((r) => {
      const brutto = summeInCent(r.totalRefundedSet);
      const teile = [
        ...r.refundLineItems.nodes.map((l) => ({ satz: satzVon(l.lineItem.id), brutto: teil(l.subtotalSet, l.totalTaxSet) })),
        ...r.refundShippingLines.nodes.map((v) => ({ satz: satzVon(v.shippingLine?.id) ?? portosatz, brutto: teil(v.subtotalAmountSet, v.taxAmountSet) })),
      ];
      return { id: nummerAus(r.id), datum: tagAus(r.createdAt ?? b.updatedAt), brutto, grund: r.note, teile: erstattungTeile(brutto, teile, positionen) };
    })
    .filter((r) => r.brutto > 0);
}

/** „gid://shopify/Order/123“ → „123“ */
export const nummerAus = (gid: string): string => gid.split("/").at(-1)!.split("?")[0]!;

function bestellungAus(b: Bestellung): ShopBestellung {
  const positionen = positionenAus(b);
  const zahlungen = b.transactions.filter((t) => t.status === "SUCCESS" && (t.kind === "SALE" || t.kind === "CAPTURE"));
  const mitGutschein = zahlungen.filter((t) => GUTSCHEIN.test(t.gateway));
  const letzte = zahlungen.toSorted((a, z) => (a.processedAt ?? "").localeCompare(z.processedAt ?? "")).at(-1);
  const verschickt = b.fulfillments.filter((f) => f.status === "SUCCESS").map((f) => f.createdAt);
  const leer: ShopAnschrift = { name: "", firma: "", strasse: "", zusatz: "", plz: "", ort: "", land: "" };
  return {
    id: nummerAus(b.id),
    nummer: b.name,
    waehrung: b.currencyCode,
    brutto: summeInCent(b.totalPriceSet),
    bestelltAm: tagAus(b.createdAt),
    bezahltAm: BEZAHLT.has(b.displayFinancialStatus ?? "") ? tagAus(letzte?.processedAt ?? b.createdAt) : null,
    geliefertAm: b.displayFulfillmentStatus === "FULFILLED" && verschickt.length > 0 ? tagAus(verschickt.toSorted().at(-1)!) : null,
    storniert: Boolean(b.cancelledAt),
    test: b.test,
    zahlungsart: { id: letzte?.gateway ?? "", name: letzte?.formattedGateway || letzte?.gateway || "" },
    zahlungsreferenz: letzte?.paymentId ?? "",
    mitGutschein: summeInCent(...mitGutschein.map((t) => t.amountSet)),
    gebuehr: 0,
    email: b.email,
    ustId: (b.customAttributes.find((a) => UST_ID.test(a.key.trim()))?.value ?? "").replaceAll(/\s/g, "").toUpperCase(),
    rechnung: b.billingAddress ?? b.shippingAddress ?? leer,
    lieferung: b.shippingAddress,
    positionen,
    erstattungen: erstattungenAus(b, positionen),
    geaendertAm: b.updatedAt,
  };
}

const listenseite = z.object({
  orders: z.object({
    nodes: z.array(z.object({ id: z.string(), updatedAt: z.string() })),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullish() }),
  }),
});

export function shopifyClient(zugang: ShopifyZugang, optionen: ShopifyOptionen = {}): ShopClient {
  const abfragen = shopifyHttp(zugang, optionen);

  async function eine(id: string): Promise<ShopBestellung> {
    const { order } = await abfragen(BESTELLUNG, { id }, z.object({ order: bestellung }), KUNDENDATEN);
    // let: die Seiten der Artikel hängen aneinander
    let seite = order.lineItems;
    const artikelliste = [...seite.nodes];
    // let: zählt die Seiten
    for (let nr = 1; seite.pageInfo.hasNextPage; nr++) {
      if (nr > MAX_SEITEN) throw endlos();
      const weitere = await abfragen(WEITERE_ARTIKEL, { id, nach: seite.pageInfo.endCursor }, z.object({ order: bestellung.pick({ lineItems: true }) }));
      seite = weitere.order.lineItems;
      artikelliste.push(...seite.nodes);
    }
    return bestellungAus({ ...order, lineItems: { ...seite, nodes: artikelliste } });
  }

  return {
    async pruefen() {
      const { shop, currentAppInstallation } = await abfragen(
        "query Shop { shop { name currencyCode } currentAppInstallation { accessScopes { handle } } }",
        {},
        z.object({
          shop: z.object({ name: z.string(), currencyCode: z.string() }),
          currentAppInstallation: z.object({ accessScopes: z.array(z.object({ handle: z.string() })) }),
        }),
      );
      const rechte = new Set(currentAppInstallation.accessScopes.map((s) => s.handle));
      if (!rechte.has("read_orders") && !rechte.has("write_orders")) throw new ShopApiError("Der App fehlt das Recht read_orders.", 403);
      return {
        name: shop.name,
        waehrung: shop.currencyCode,
        hinweise: rechte.has("read_all_orders") ? [] : ["Ohne das Recht read_all_orders gibt Shopify nur Bestellungen der letzten 60 Tage heraus."],
      };
    },
    async seite(seit) {
      const ids = new Set<string>();
      // let: Seitenmarke; mehr als eine Seite braucht es nur, wenn alle im selben Augenblick geändert wurden
      let nach: string | null = null;
      // let: zählt die Seiten
      for (let nr = 0; nr < MAX_SEITEN; nr++) {
        const { orders }: z.output<typeof listenseite> = await abfragen(LISTE, { suche: `updated_at:>='${seit}'`, nach }, listenseite);
        for (const { id } of orders.nodes) ids.add(id);
        const bis = orders.nodes.at(-1)?.updatedAt ?? null;
        const weitere = orders.pageInfo.hasNextPage;
        nach = orders.pageInfo.endCursor ?? null;
        if (weitere && bis !== null && Date.parse(bis) <= Date.parse(seit)) continue;
        const bestellungen: ShopBestellung[] = [];
        for (const id of ids) bestellungen.push(await eine(id));
        return { bestellungen, bis, weitere };
      }
      throw endlos();
    },
  };
}
