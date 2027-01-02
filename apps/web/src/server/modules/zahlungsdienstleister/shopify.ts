import { SHOPIFY_NICHT_UNTERSTUETZT, shopifyBewegung, shopLieferung } from "@haben/import";
import { z } from "zod";
import { berlinTimestamp } from "../bank/index.ts";
import type { PspAdapter } from "./adapter.ts";
import { deutschesFenster } from "./deutsches-fenster.ts";
import { minusDays, utcDay } from "./regeln.ts";
import {
  SHOP_FELDER,
  shopAdresse,
  shopFehler,
  type ShopZugang,
  shopHinweis,
  shopifyGuthabenVon,
  shopZugangAusEingabe,
  shopZugangLesen,
} from "./shop-zugang.ts";

/*
 * Adapter für Shopify Payments: Zahlungen, Erstattungen, Gebühren und Auszahlungen des Guthabens. Die Umsätze heißen wie im CSV-Export
 * „Transaktionen“, damit Datei und Abruf dieselben sind. Die Bestellungen selbst holt das Modul shops.
 */

const configSchema = z.object({ adresse: z.string().transform((text) => shopAdresse("shopify", text)) }).strict();
type Config = z.infer<typeof configSchema>;

/** Shopify trägt Bewegungen mit dem Tag der Zahlung nach, meist binnen eines Tages */
const UEBERLAPP_TAGE = 7;

export const shopifyAdapter: PspAdapter<ShopZugang, Config> = {
  provider: "shopify",
  name: "Shopify Payments",
  beschreibung:
    "OpenBuch holt Zahlungen, Erstattungen, Gebühren und Auszahlungen von Shopify Payments. Dafür braucht es eine eigene App im Dev Dashboard von Shopify mit den Rechten read_shopify_payments_accounts und read_shopify_payments_payouts. Bestellungen als Rechnungen übernimmst du unter Einstellungen › Webshops.",
  link: { url: "https://dev.shopify.com/dashboard", text: "Dev Dashboard von Shopify" },
  zugangName: "Client-ID",
  felder: [{ name: "adresse", label: "Adresse des Shops", art: "text", config: true, standard: "", hint: "Endet auf .myshopify.com" }, ...SHOP_FELDER.shopify],
  zugangLesen: shopZugangLesen,
  configSchema: configSchema as unknown as z.ZodType<Config>,
  zugangAusEingabe: (eingabe, config, bisher) => shopZugangAusEingabe("shopify", config.adresse, eingabe, bisher?.zugang ?? null),
  async pruefen(zugang) {
    try {
      return { accountId: (await shopifyGuthabenVon(zugang).konto()).id, keyHint: shopHinweis(zugang) };
    } catch (error) {
      throw shopFehler("Shopify", "shopify", error);
    }
  },
  fenster: deutschesFenster,
  async holen(zugang, _config, { accountId, dateFrom, dateTo, now }) {
    const transaktionen = await shopifyGuthabenVon(zugang).bewegungen(dateFrom, dateTo);
    const gelesen = transaktionen.map((t) => ({ id: t.id.split("/").at(-1)!, tag: t.transactionDate.slice(0, 10), ergebnis: shopifyBewegung(t) }));
    const offen = gelesen.flatMap(({ id, tag, ergebnis }) => (typeof ergebnis === "string" ? [{ sourceEventId: id, bookingDate: tag, reason: ergebnis }] : []));
    const bewegungen = gelesen.flatMap(({ ergebnis }) => (typeof ergebnis === "string" ? [] : [ergebnis]));
    const input = shopLieferung({
      provider: "shopify",
      format: "shopify-payments-api",
      name: "Shopify",
      konto: accountId,
      von: dateFrom,
      bis: dateTo,
      jetzt: now,
      abgerufen: berlinTimestamp(now),
      bewegungen,
      offen,
    });
    const nicht =
      offen.length > 0 ? [`${offen.length} Bewegungen nicht übernommen (${SHOPIFY_NICHT_UNTERSTUETZT}): ${offen.map((o) => o.sourceEventId).join(", ")}.`] : [];
    return {
      input,
      inhalt: input.statement.transactions,
      eintraege: transaktionen.length,
      hinweise: [],
      meldungen: [...input.statement.warnings, ...nicht],
      leer: input.batch.movements.length === 0 && input.batch.unsupported.length === 0,
    };
  },
  naechsterStart: ({ fetchFrom }, now) => [minusDays(utcDay(now), UEBERLAPP_TAGE), fetchFrom].sort().at(-1)!,
  standNachFehler: "bisher",
};
