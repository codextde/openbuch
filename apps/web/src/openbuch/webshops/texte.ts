import type { getWebshops } from "../../server/functions/webshops.ts";

export type WebshopDaten = Awaited<ReturnType<typeof getWebshops>>;
export type Webshop = WebshopDaten["shops"][number];
export type ShopVorgang = WebshopDaten["letzte"][number];
export type KlaerVorgang = WebshopDaten["klaeren"][number];

export const BELEGARTEN = [
  {
    value: "rechnung",
    label: "Eine Rechnung je Bestellung",
    hinweis: "OpenBuch schreibt die Rechnungen. Schalte Rechnungen im Shop dann ab, sonst schuldest du die Steuer doppelt (§ 14c UStG).",
  },
  {
    value: "sammel",
    label: "Ein Sammelbeleg je Tag",
    hinweis: "Privatkunden im Inland stehen je Tag auf einem Beleg. Unternehmen und Kunden im Ausland bekommen eine Rechnung.",
  },
  {
    value: "shop",
    label: "Der Shop schreibt die Rechnungen",
    hinweis: "OpenBuch bucht nur die Umsätze, je Tag ein Beleg, und schreibt keine Rechnungen. Heb die Rechnungen des Shops auf (§ 14b UStG).",
  },
] as const;

export const belegartName = (wert: Webshop["belegart"]): string => BELEGARTEN.find((b) => b.value === wert)!.label;

/** Woher der Zugang kommt, je Anbieter */
export const ANLEITUNG = {
  woocommerce: {
    text: "In WordPress unter WooCommerce › Einstellungen › Erweitert › REST-API einen Schlüssel mit der Berechtigung „Lesen“ anlegen.",
    adresse: "Wie im Browser, etwa https://shop.beispiel.de",
    link: { url: "https://woocommerce.com/document/woocommerce-rest-api/", text: "Anleitung von WooCommerce" },
  },
  shopify: {
    text: "Im Dev Dashboard von Shopify eine eigene App mit den Rechten read_orders, read_all_orders, read_shopify_payments_accounts und read_shopify_payments_payouts anlegen und in deinem Shop installieren.",
    adresse: "Endet auf .myshopify.com, zu finden im Shopify-Admin unter Einstellungen › Domains",
    link: { url: "https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard", text: "Anleitung von Shopify" },
  },
} as const;
