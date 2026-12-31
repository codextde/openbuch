import { epagesAntwort } from "./testshop-epages.ts";
import { shopwareAntwort } from "./testshop-shopware.ts";

/*
 * Nachgebauter Webshop für Tests: antwortet wie die REST-API von WooCommerce und die Admin API von Shopify auf die Abfragen, die OpenBuch
 * stellt, Shopware und ePages in eigenen Dateien daneben. Alle lesen dieselben Bestellungen, damit ein Test jeden Shop gleich prüft.
 */

export interface Testposition {
  name: string;
  /** Cent */
  brutto: number;
  /** Prozent */
  satz: number;
  menge?: number;
  art?: "artikel" | "versand" | "gutschein";
  /** Ob verschickt wird; nur Shopify und Shopware sagen es */
  versand?: boolean;
  /** Nur Shopware: Art der Position („promotion“, „credit“), ihre Teile je Satz und wann sie dazukam */
  typ?: string;
  teile?: { brutto: number; satz: number }[];
  am?: string;
}

export interface Testerstattung {
  id: number;
  am: string;
  brutto: number;
  grund?: string;
  /** Stellen der erstatteten Positionen; ohne sie nennt der Shop nur den Betrag */
  positionen?: number[];
  /** Nur Shopware: Die Rückzahlung läuft noch */
  laeuft?: boolean;
}

export interface Testbestellung {
  id: number;
  nummer?: string;
  bestellt: string;
  geaendert: string;
  bezahlt?: string;
  verschickt?: string;
  storniert?: boolean;
  test?: boolean;
  waehrung?: string;
  zahlungsart?: string;
  zahlungsreferenz?: string;
  gebuehr?: number;
  /** So viel ist mit einem Gutschein bezahlt; nur Shopify sagt es */
  mitGutschein?: number;
  kunde?: { vorname?: string; nachname?: string; firma?: string; strasse?: string; plz?: string; ort?: string; land?: string; email?: string; ustId?: string };
  positionen: Testposition[];
  /** Shopware und ePages: Preise ohne Steuer („net“) oder gar keine Steuer berechnet */
  steuerart?: "net" | "tax-free";
  /** Nur ePages mit „tax-free“: Der Shop rechnet in Nettopreisen */
  nettopreise?: boolean;
  /** Nur Shopware: Zustand der Zahlung, wenn die Erweiterung keine Rückzahlungen anlegt */
  zustand?: "paid" | "refunded" | "refunded_partially" | "chargeback";
  /** Nur Shopware: Der Kunde hat nur einen Teil gezahlt; „paid“ steht dann nicht im Verlauf */
  angezahlt?: boolean;
  /** Nur ePages: Gutschein über den ganzen Warenkorb, in Cent, und der Tag der Rücksendung */
  gutschein?: number | undefined;
  zurueck?: string;
  /** Weicht die Summe von den Positionen ab, etwa durch ein Plugin */
  brutto?: number;
  erstattungen?: Testerstattung[];
}

export interface Testguthaben {
  id: number;
  art: string;
  am: string;
  brutto: number;
  gebuehr: number;
  bestellung?: number;
  auszahlung?: number;
  waehrung?: string;
}

export interface Testshop {
  bestellungen: Testbestellung[];
  guthaben?: Testguthaben[];
  /** false: Shopify gibt Kundendaten nicht heraus */
  kundendaten?: boolean;
  rechte?: string[];
  /** Version von Shopware; ohne sie eine neue */
  version?: string;
  /** Rechte, die der Rolle in Shopware fehlen */
  fehlendeRechte?: string[];
  /** So oft hat Shopware ein Token ausgegeben; nur das letzte gilt */
  anmeldungen?: number;
  /** Antwort statt der nachgebauten, etwa eine Störung */
  stoerung?: (url: URL, body: string) => Response | null;
}

export const TESTSCHLUESSEL = {
  schluessel: "ck_test_1234567890",
  geheimnis: "cs_test_0987654321",
  clientId: "client-1234",
  clientSecret: "secret-5678",
  token: "shpat_test_4321",
  zugangsId: "SWIATEST1234",
  schluesselSicher: "geheim-9876",
  epages: "epages-token-2468",
};

const dezimal = (cent: number, stellen = 2): string => (cent / 100).toFixed(stellen);
const netto = (p: Testposition): number => p.brutto / (1 + p.satz / 100);
const summe = (b: Testbestellung): number => b.brutto ?? b.positionen.reduce((s, p) => s + p.brutto, 0);
const json = (daten: unknown, status = 200): Response => Response.json(daten, { status });

/* WooCommerce */

const wooZeit = (iso: string | undefined): string | null => (iso ? new Date(iso).toISOString().slice(0, 19) : null);
const wooStatus = (b: Testbestellung): string => (b.storniert ? "cancelled" : !b.bezahlt ? "pending" : b.verschickt ? "completed" : "processing");

const wooZeile = (p: Testposition, id: number, vorzeichen = 1) => ({
  id,
  name: p.name,
  method_title: p.art === "versand" ? p.name : undefined,
  sku: `ART-${id}`,
  quantity: (p.menge ?? 1) * vorzeichen,
  total: dezimal(netto(p) * vorzeichen, 4),
  total_tax: dezimal((p.brutto - netto(p)) * vorzeichen, 4),
  taxes: p.satz === 0 ? [] : [{ id: p.satz * 10, total: dezimal((p.brutto - netto(p)) * vorzeichen, 4) }],
  meta_data: [],
});

function wooBestellung(b: Testbestellung) {
  const k = b.kunde ?? {};
  const anschrift = {
    first_name: k.vorname ?? "Erika",
    last_name: k.nachname ?? "Muster",
    company: k.firma ?? "",
    address_1: k.strasse ?? "Musterweg 1",
    address_2: "",
    city: k.ort ?? "Berlin",
    postcode: k.plz ?? "10115",
    country: k.land ?? "DE",
  };
  const zeilen = b.positionen.map((p, i) => ({ p, zeile: wooZeile(p, b.id * 100 + i) }));
  return {
    id: b.id,
    number: b.nummer ?? String(b.id),
    status: wooStatus(b),
    currency: b.waehrung ?? "EUR",
    total: dezimal(summe(b), 4),
    date_created_gmt: wooZeit(b.bestellt),
    date_modified_gmt: wooZeit(b.geaendert),
    date_paid_gmt: wooZeit(b.bezahlt),
    date_completed_gmt: wooZeit(b.verschickt),
    payment_method: b.zahlungsart ?? "woocommerce_payments",
    payment_method_title: b.zahlungsart ?? "Karte",
    transaction_id: b.zahlungsreferenz ?? "",
    billing: { ...anschrift, email: k.email ?? "erika@example.com" },
    shipping: anschrift,
    meta_data: [
      ...(k.ustId ? [{ key: "_billing_vat_id", value: k.ustId }] : []),
      ...(b.gebuehr ? [{ key: "_wcpay_transaction_fee", value: dezimal(b.gebuehr) }] : []),
    ],
    line_items: zeilen.filter(({ p }) => p.art !== "versand").map(({ zeile }) => zeile),
    shipping_lines: zeilen.filter(({ p }) => p.art === "versand").map(({ zeile }) => zeile),
    fee_lines: [],
    tax_lines: [...new Set(b.positionen.map((p) => p.satz))].filter((satz) => satz > 0).map((satz) => ({ rate_id: satz * 10, rate_percent: satz })),
    refunds: (b.erstattungen ?? []).map((e) => ({ id: e.id, total: `-${dezimal(e.brutto)}` })),
  };
}

const wooErstattung = (b: Testbestellung, e: Testerstattung) => {
  const zeilen = (e.positionen ?? []).map((i) => ({
    versand: b.positionen[i]!.art === "versand",
    zeile: { ...wooZeile(b.positionen[i]!, e.id * 100 + i, -1), meta_data: [{ key: "_refunded_item_id", value: String(b.id * 100 + i) }] },
  }));
  return {
    id: e.id,
    date_created_gmt: wooZeit(e.am),
    amount: dezimal(e.brutto),
    reason: e.grund ?? "",
    line_items: zeilen.filter((z) => !z.versand).map((z) => z.zeile),
    shipping_lines: zeilen.filter((z) => z.versand).map((z) => z.zeile),
    fee_lines: [],
  };
};

function wooAntwort(shop: Testshop, url: URL, kopf: Headers): Response {
  if (url.pathname.endsWith("/wp-json/")) return json({ name: "Testshop" });
  const erwartet = `Basic ${btoa(`${TESTSCHLUESSEL.schluessel}:${TESTSCHLUESSEL.geheimnis}`)}`;
  if (kopf.get("authorization") !== erwartet) return json({ code: "woocommerce_rest_cannot_view", message: "Sie dürfen diese Ressource nicht einsehen." }, 401);
  const erstattung = /\/orders\/(\d+)\/refunds$/.exec(url.pathname);
  if (erstattung) {
    const b = shop.bestellungen.find((x) => x.id === Number(erstattung[1]))!;
    return json((b.erstattungen ?? []).map((e) => wooErstattung(b, e)));
  }
  const nach = url.searchParams.get("modified_after") ?? "";
  const jeSeite = Number(url.searchParams.get("per_page") ?? 10);
  const seite = Number(url.searchParams.get("page") ?? 1);
  const passend = shop.bestellungen.map(wooBestellung).filter((b) => b.date_modified_gmt! > nach);
  const sortiert = passend.toSorted((a, b) => a.date_modified_gmt!.localeCompare(b.date_modified_gmt!) || a.id - b.id);
  return json(sortiert.slice((seite - 1) * jeSeite, seite * jeSeite));
}

/* Shopify */

const geld = (cent: number) => ({ shopMoney: { amount: dezimal(cent) } });
const gid = (art: string, id: number | string) => `gid://shopify/${art}/${id}`;
const steuer = (p: Testposition) => (p.satz === 0 ? [] : [{ ratePercentage: p.satz, priceSet: geld(Math.round(p.brutto - netto(p))) }]);

const shopifyZahlung = (b: Testbestellung, betrag: number) => ({
  id: gid("OrderTransaction", b.id),
  kind: "SALE",
  status: "SUCCESS",
  gateway: b.zahlungsart ?? "shopify_payments",
  amountSet: geld(betrag),
  formattedGateway: "Shopify Payments",
  processedAt: b.bezahlt,
  paymentId: b.zahlungsreferenz ?? null,
});

const shopifyZahlungen = (b: Testbestellung) =>
  b.bezahlt
    ? [
        ...(b.mitGutschein ? [{ ...shopifyZahlung(b, b.mitGutschein), gateway: "gift_card", formattedGateway: "Gift Card" }] : []),
        ...(b.mitGutschein === summe(b) ? [] : [shopifyZahlung(b, summe(b) - (b.mitGutschein ?? 0))]),
      ]
    : [];

function shopifyBestellung(b: Testbestellung, kundendaten: boolean) {
  const k = b.kunde ?? {};
  const anschrift = kundendaten
    ? {
        name: `${k.vorname ?? "Erika"} ${k.nachname ?? "Muster"}`,
        company: k.firma ?? null,
        address1: k.strasse ?? "Musterweg 1",
        address2: null,
        zip: k.plz ?? "10115",
        city: k.ort ?? "Berlin",
        countryCodeV2: k.land ?? "DE",
      }
    : null;
  const zeilen = b.positionen.map((p, i) => ({ p, i }));
  const erstattet = (b.erstattungen ?? []).reduce((s, e) => s + e.brutto, 0);
  return {
    id: gid("Order", b.id),
    name: b.nummer ?? `#${b.id}`,
    createdAt: b.bestellt,
    updatedAt: b.geaendert,
    cancelledAt: b.storniert ? b.geaendert : null,
    test: b.test ?? false,
    currencyCode: b.waehrung ?? "EUR",
    taxesIncluded: true,
    displayFinancialStatus: !b.bezahlt ? "PENDING" : erstattet === 0 ? "PAID" : erstattet === summe(b) ? "REFUNDED" : "PARTIALLY_REFUNDED",
    displayFulfillmentStatus: b.verschickt ? "FULFILLED" : "UNFULFILLED",
    email: kundendaten ? (k.email ?? "erika@example.com") : null,
    totalPriceSet: geld(summe(b)),
    billingAddress: anschrift,
    shippingAddress: anschrift,
    customAttributes: k.ustId ? [{ key: "USt-IdNr.", value: k.ustId }] : [],
    fulfillments: b.verschickt ? [{ createdAt: b.verschickt, status: "SUCCESS" }] : [],
    transactions: shopifyZahlungen(b),
    shippingLines: {
      nodes: zeilen
        .filter(({ p }) => p.art === "versand")
        .map(({ p, i }) => ({
          id: gid("ShippingLine", b.id * 100 + i),
          title: p.name,
          isRemoved: false,
          originalPriceSet: geld(p.brutto),
          discountAllocations: [],
          taxLines: steuer(p),
        })),
    },
    refunds: (b.erstattungen ?? []).map((e) => {
      const teile = (e.positionen ?? []).map((i) => ({ p: b.positionen[i]!, i }));
      return {
        id: gid("Refund", e.id),
        createdAt: e.am,
        note: e.grund ?? null,
        totalRefundedSet: geld(e.brutto),
        refundLineItems: {
          nodes: teile
            .filter(({ p }) => p.art !== "versand")
            .map(({ p, i }) => ({
              subtotalSet: geld(p.brutto),
              totalTaxSet: geld(Math.round(p.brutto - netto(p))),
              lineItem: { id: gid("LineItem", b.id * 100 + i) },
            })),
        },
        refundShippingLines: {
          nodes: teile
            .filter(({ p }) => p.art === "versand")
            .map(({ p, i }) => ({
              subtotalAmountSet: geld(p.brutto),
              taxAmountSet: geld(Math.round(p.brutto - netto(p))),
              shippingLine: { id: gid("ShippingLine", b.id * 100 + i) },
            })),
        },
      };
    }),
    lineItems: {
      nodes: zeilen
        .filter(({ p }) => p.art !== "versand")
        .map(({ p, i }) => ({
          id: gid("LineItem", b.id * 100 + i),
          name: p.name,
          sku: `ART-${b.id * 100 + i}`,
          quantity: p.menge ?? 1,
          isGiftCard: p.art === "gutschein",
          requiresShipping: p.versand ?? true,
          originalTotalSet: geld(p.brutto),
          discountAllocations: [],
          taxLines: steuer(p),
        })),
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  };
}

const shopifyGuthaben = (shop: Testshop, g: Testguthaben) => {
  const bestellung = shop.bestellungen.find((b) => b.id === g.bestellung);
  const waehrung = g.waehrung ?? "EUR";
  const betrag = (cent: number) => ({ amount: dezimal(cent), currencyCode: waehrung });
  return {
    id: gid("ShopifyPaymentsBalanceTransaction", g.id),
    type: g.art,
    test: false,
    transactionDate: g.am,
    amount: betrag(g.brutto),
    fee: betrag(g.gebuehr),
    net: betrag(g.brutto - g.gebuehr),
    associatedOrder: g.bestellung ? { id: gid("Order", g.bestellung), name: bestellung?.nummer ?? `#${g.bestellung}` } : null,
    associatedPayout: g.auszahlung ? { id: gid("ShopifyPaymentsPayout", g.auszahlung) } : null,
  };
};

const LETZTE_SEITE = { hasNextPage: false, endCursor: null };

function shopifyDaten(shop: Testshop, query: string, variables: Record<string, string>): unknown {
  if (query.startsWith("query Shop "))
    return {
      shop: { name: "Testshop", currencyCode: "EUR" },
      currentAppInstallation: { accessScopes: (shop.rechte ?? ["read_orders"]).map((handle) => ({ handle })) },
    };
  if (query.startsWith("query Konto "))
    return { shop: { name: "Testshop" }, shopifyPaymentsAccount: shop.guthaben ? { id: gid("ShopifyPaymentsAccount", 77) } : null };
  if (query.startsWith("query Guthaben"))
    return { shopifyPaymentsAccount: { balanceTransactions: { nodes: (shop.guthaben ?? []).map((g) => shopifyGuthaben(shop, g)), pageInfo: LETZTE_SEITE } } };
  if (query.startsWith("query Bestellungen")) {
    const seit = Date.parse(/updated_at:>='([^']+)'/.exec(variables.suche!)![1]!);
    const passend = shop.bestellungen.filter((b) => Date.parse(b.geaendert) >= seit).toSorted((a, b) => a.geaendert.localeCompare(b.geaendert));
    return { orders: { nodes: passend.map((b) => ({ id: gid("Order", b.id), updatedAt: b.geaendert })), pageInfo: LETZTE_SEITE } };
  }
  return { order: shopifyBestellung(shop.bestellungen.find((b) => gid("Order", b.id) === variables.id)!, shop.kundendaten ?? true) };
}

function shopifyAntwort(shop: Testshop, url: URL, kopf: Headers, text: string): Response {
  if (url.pathname === "/admin/oauth/access_token") {
    const form = new URLSearchParams(text);
    const richtig = form.get("client_id") === TESTSCHLUESSEL.clientId && form.get("client_secret") === TESTSCHLUESSEL.clientSecret;
    return richtig
      ? json({ access_token: TESTSCHLUESSEL.token, scope: "read_orders", expires_in: 86399 })
      : json({ error: "invalid_client", error_description: "Client ist unbekannt" }, 401);
  }
  if (kopf.get("x-shopify-access-token") !== TESTSCHLUESSEL.token) return json({ errors: "[API] Invalid API key or access token" }, 401);
  const { query, variables } = JSON.parse(text) as { query: string; variables: Record<string, string> };
  const ohneKundendaten = shop.kundendaten === false && query.startsWith("query Bestellung(");
  return json({
    data: shopifyDaten(shop, query, variables),
    ...(ohneKundendaten
      ? { errors: [{ message: "This app is not approved to access the Order object.", path: ["order", "email"], extensions: { code: "ACCESS_DENIED" } }] }
      : {}),
  });
}

/** Antwortet auf eine Anfrage; `shop` darf der Test zwischen zwei Abrufen ändern */
export function testshop(shop: Testshop): (url: string | URL, init?: RequestInit) => Promise<Response> {
  return async (url, init = {}) => {
    const ziel = new URL(url);
    const kopf = new Headers(init.headers);
    const body = String(init.body ?? "");
    const stoerung = shop.stoerung?.(ziel, body);
    if (stoerung) return stoerung;
    if (ziel.pathname.startsWith("/admin/")) return shopifyAntwort(shop, ziel, kopf, body);
    if (ziel.pathname.includes("/api/")) return shopwareAntwort(shop, ziel, kopf, body);
    return ziel.pathname.startsWith("/rs/shops/") ? epagesAntwort(shop, ziel, kopf) : wooAntwort(shop, ziel, kopf);
  };
}
