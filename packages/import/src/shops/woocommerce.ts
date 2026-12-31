import { type BasisPoints, EU_STEUERSAETZE, TAX_RATES } from "@haben/core";
import { z } from "zod";
import { anGesamtbetrag, erstattungTeile, satzAus, summeInCent, tagAus } from "./betrag.ts";
import { endlos, MAX_SEITEN, shopHttp, type ShopHttpOptions } from "./http.ts";
import type { ShopAnschrift, ShopBestellung, ShopClient, ShopErstattung, ShopPosition } from "./types.ts";

/*
 * WooCommerce über die REST-API v3 mit einem Schlüsselpaar des Betreibers, nur lesend
 * (https://woocommerce.github.io/woocommerce-rest-api-docs/, WooCommerce › Einstellungen › Erweitert › REST-API). Netto und Steuer
 * kommen mit vier Nachkommastellen, damit der Bruttobetrag jeder Position stimmt.
 */

const text = z
  .string()
  .nullish()
  .transform((wert) => wert?.trim() ?? "");
const betrag = z.union([z.string(), z.number()]).transform((wert) => String(wert || "0"));
const kennung = z.union([z.number(), z.string()]).transform(String);

const anschrift = z.looseObject({
  first_name: text,
  last_name: text,
  company: text,
  address_1: text,
  address_2: text,
  city: text,
  postcode: text,
  country: text,
  email: text,
});

const metadaten = z
  .array(z.looseObject({ key: z.string(), value: z.unknown() }))
  .nullish()
  .transform((liste) => liste ?? []);

const steuerteile = z
  .array(z.looseObject({ id: kennung, total: betrag.optional() }))
  .nullish()
  .transform((liste) => liste ?? []);

const zeile = z.looseObject({
  id: kennung,
  name: text,
  method_title: text,
  sku: text,
  quantity: z.number().nullish(),
  total: betrag,
  total_tax: betrag,
  taxes: steuerteile,
  meta_data: metadaten,
});
type Zeile = z.output<typeof zeile>;

const zeilen = z
  .array(zeile)
  .nullish()
  .transform((liste) => liste ?? []);

const bestellung = z.looseObject({
  id: kennung,
  number: kennung,
  status: z.string(),
  currency: z.string(),
  total: betrag,
  date_created_gmt: z.string(),
  date_modified_gmt: z.string(),
  date_paid_gmt: z.string().nullish(),
  date_completed_gmt: z.string().nullish(),
  payment_method: text,
  payment_method_title: text,
  transaction_id: text,
  billing: anschrift,
  shipping: anschrift.nullish(),
  meta_data: metadaten,
  line_items: zeilen,
  shipping_lines: zeilen,
  fee_lines: zeilen,
  tax_lines: z
    .array(z.looseObject({ rate_id: kennung, rate_percent: z.number().nullish() }))
    .nullish()
    .transform((liste) => liste ?? []),
  refunds: z
    .array(z.looseObject({ id: kennung }))
    .nullish()
    .transform((liste) => liste ?? []),
});
type Bestellung = z.output<typeof bestellung>;

const erstattung = z.looseObject({
  id: kennung,
  date_created_gmt: z.string(),
  amount: betrag,
  reason: text,
  line_items: zeilen,
  shipping_lines: zeilen,
  fee_lines: zeilen,
});

const STORNIERT = new Set(["cancelled", "failed", "trash"]);
/** Felder verbreiteter Erweiterungen (Germanized, German Market, EU VAT Number) für die USt-IdNr. des Kunden */
const UST_ID = ["_billing_vat_id", "billing_vat_id", "_billing_vat", "billing_vat", "_billing_vat_number", "_vat_number", "vat_number", "_shipping_vat_id"];
/** Gebühr des Zahlungsdienstes, wie seine Erweiterung sie an der Bestellung vermerkt */
const GEBUEHR = ["_stripe_fee", "_wcpay_transaction_fee", "_paypal_transaction_fee", "_ppcp_paypal_fees", "PayPal Transaction Fee"];

const SAETZE: readonly BasisPoints[] = [...new Set([...TAX_RATES, ...EU_STEUERSAETZE.map((s) => s.satz)])];

const metawert = (meta: Bestellung["meta_data"], namen: readonly string[]): string => {
  const wert = namen.map((name) => meta.find((m) => m.key === name)?.value).find((v) => (typeof v === "string" && v.trim()) || typeof v === "number");
  return wert === undefined ? "" : String(wert).trim();
};

function gebuehrVon(meta: Bestellung["meta_data"]): number {
  const wert = metawert(meta, GEBUEHR);
  if (/^\d+(\.\d+)?$/.test(wert)) return summeInCent(wert);
  // PayPal Payments speichert die Aufschlüsselung als Objekt
  const paypal = z
    .object({ paypal_fee: z.object({ value: z.string().regex(/^\d+(\.\d+)?$/), currency_code: z.literal("EUR") }) })
    .safeParse(meta.find((m) => m.key === "_ppcp_paypal_fees")?.value);
  return paypal.success ? summeInCent(paypal.data.paypal_fee.value) : 0;
}

const anschriftAus = (a: z.output<typeof anschrift>): ShopAnschrift => ({
  name: [a.first_name, a.last_name].filter(Boolean).join(" "),
  firma: a.company,
  strasse: a.address_1,
  zusatz: a.address_2,
  plz: a.postcode,
  ort: a.city,
  land: a.country.toUpperCase(),
});

/** Satz einer Zeile über die Steuerzeilen der Bestellung; bei mehreren Steuern auf einer Zeile bleibt er offen */
function satzDerZeile(z: Zeile, brutto: number, steuer: number, saetze: ReadonlyMap<string, number>): BasisPoints | null {
  const belegt = z.taxes.filter((t) => t.total !== undefined && summeInCent(t.total) !== 0);
  if (belegt.length > 1) return null;
  return satzAus(belegt[0] ? (saetze.get(belegt[0].id) ?? null) : null, brutto, steuer, SAETZE);
}

const positionAus =
  (art: ShopPosition["art"], saetze: ReadonlyMap<string, number>) =>
  (z: Zeile): ShopPosition => {
    const brutto = summeInCent(z.total, z.total_tax);
    const steuer = summeInCent(z.total_tax);
    const bezeichnung = z.name || z.method_title || (art === "versand" ? "Versand" : "Gebühr");
    return {
      id: `${art}-${z.id}`,
      art,
      bezeichnung,
      artikelnummer: z.sku,
      menge: z.quantity || 1,
      brutto,
      steuer,
      satz: satzDerZeile(z, brutto, steuer, saetze),
      versand: art === "versand" ? true : null,
    };
  };

function erstattungAus(e: z.output<typeof erstattung>, positionen: ShopPosition[], saetze: ReadonlyMap<string, number>): ShopErstattung {
  const brutto = Math.abs(summeInCent(e.amount));
  const zeilenDazu = [...e.line_items, ...e.shipping_lines, ...e.fee_lines].map((z) => {
    const teil = Math.abs(summeInCent(z.total, z.total_tax));
    const steuer = Math.abs(summeInCent(z.total_tax));
    const ursprung = String(z.meta_data.find((m) => m.key === "_refunded_item_id")?.value ?? "");
    return { brutto: teil, satz: positionen.find((p) => ursprung && p.id.endsWith(`-${ursprung}`))?.satz ?? satzDerZeile(z, teil, steuer, saetze) };
  });
  return { id: e.id, datum: tagAus(e.date_created_gmt), brutto, grund: e.reason, teile: erstattungTeile(brutto, zeilenDazu, positionen) };
}

/** WooCommerce nennt GMT ohne Zeitzone */
const geaendert = (b: Bestellung): string => `${b.date_modified_gmt.replace(/Z$/, "")}Z`;

function bestellungAus(b: Bestellung, erstattungen: z.output<typeof erstattung>[]): ShopBestellung {
  const brutto = summeInCent(b.total);
  const saetze = new Map(b.tax_lines.flatMap((t) => (typeof t.rate_percent === "number" ? [[t.rate_id, t.rate_percent] as const] : [])));
  const positionen = anGesamtbetrag(
    [
      ...b.line_items.map(positionAus("artikel", saetze)),
      ...b.shipping_lines.map(positionAus("versand", saetze)),
      ...b.fee_lines.map(positionAus("gebuehr", saetze)),
    ].filter((p) => p.brutto !== 0 || p.art === "artikel"),
    brutto,
  );
  const lieferung = b.shipping ? anschriftAus(b.shipping) : null;
  return {
    id: b.id,
    nummer: b.number,
    waehrung: b.currency.toUpperCase(),
    brutto,
    bestelltAm: tagAus(b.date_created_gmt),
    // Unabhängig vom Zustand: Auch eine stornierte Bestellung war bezahlt; wer noch auf Geld wartet („on-hold“), hat hier nichts
    bezahltAm: b.date_paid_gmt ? tagAus(b.date_paid_gmt) : null,
    geliefertAm: b.date_completed_gmt ? tagAus(b.date_completed_gmt) : null,
    storniert: STORNIERT.has(b.status),
    test: false,
    zahlungsart: { id: b.payment_method, name: b.payment_method_title || b.payment_method },
    zahlungsreferenz: b.transaction_id,
    // Gutschein-Erweiterungen mindern den Gesamtbetrag; dann passt er nicht zu den Positionen
    mitGutschein: 0,
    gebuehr: gebuehrVon(b.meta_data),
    email: b.billing.email,
    ustId: metawert(b.meta_data, UST_ID).replaceAll(/\s/g, "").toUpperCase(),
    rechnung: anschriftAus(b.billing),
    lieferung: lieferung?.land ? lieferung : null,
    positionen,
    erstattungen: erstattungen.map((e) => erstattungAus(e, positionen, saetze)),
    geaendertAm: geaendert(b),
  };
}

export interface WooCommerceZugang {
  adresse: string;
  schluessel: string;
  geheimnis: string;
}

const JE_SEITE = 50;

export function wooCommerceClient({ adresse, schluessel, geheimnis }: WooCommerceZugang, optionen: ShopHttpOptions = {}): ShopClient {
  const json = shopHttp(optionen);
  const basis = `${adresse.replace(/\/+$/, "")}/wp-json`;
  const kopf = { authorization: `Basic ${Buffer.from(`${schluessel}:${geheimnis}`).toString("base64")}`, accept: "application/json" };
  const holen = <T>(pfad: string, schema: z.ZodType<T>) => json(`${basis}${pfad}`, { headers: kopf }, schema);

  async function mitErstattungen(b: Bestellung): Promise<ShopBestellung> {
    if (b.refunds.length === 0) return bestellungAus(b, []);
    const { daten } = await holen(`/wc/v3/orders/${b.id}/refunds?dp=4&per_page=100`, z.array(erstattung));
    return bestellungAus(b, daten);
  }

  return {
    async pruefen() {
      // Erst die Bestellungen: Nur sie zeigen, ob der Schlüssel lesen darf
      const { daten } = await holen("/wc/v3/orders?per_page=1&_fields=id,currency", z.array(z.looseObject({ currency: z.string() })));
      const start = await json(`${basis}/`, { headers: { accept: "application/json" } }, z.looseObject({ name: text }));
      return { name: start.daten.name || new URL(adresse).hostname, waehrung: daten[0]?.currency.toUpperCase() ?? "", hinweise: [] };
    },
    async seite(seit) {
      // Der Shop filtert „nach“ einer ganzen Sekunde: eine Sekunde zurück, sonst fehlte, was in derselben geändert wurde
      const nach = new Date(Date.parse(seit) - 1000).toISOString().slice(0, 19);
      const query = new URLSearchParams({
        modified_after: nach,
        dates_are_gmt: "true",
        orderby: "modified",
        order: "asc",
        per_page: String(JE_SEITE),
        dp: "4",
      });
      const gelesen = new Map<string, Bestellung>();
      // let: Nummer der Seite; eine weitere braucht es nur, wenn alle Bestellungen in derselben Sekunde geändert wurden
      for (let seite = 1; seite <= MAX_SEITEN; seite++) {
        const { daten } = await holen(`/wc/v3/orders?${query}&page=${seite}`, z.array(bestellung));
        const bisher = gelesen.size;
        for (const b of daten) {
          // Kommt eine zweimal, zählt die spätere Stelle: Die letzte nennt den Stand für den nächsten Abruf
          gelesen.delete(b.id);
          gelesen.set(b.id, b);
        }
        const weitere = daten.length === JE_SEITE;
        if (weitere && gelesen.size === bisher) break;
        if (weitere && Date.parse(geaendert(daten.at(-1)!)) <= Date.parse(seit)) continue;
        const bestellungen: ShopBestellung[] = [];
        for (const b of gelesen.values()) bestellungen.push(await mitErstattungen(b));
        return { bestellungen, bis: bestellungen.at(-1)?.geaendertAm ?? null, weitere };
      }
      throw endlos();
    },
  };
}
