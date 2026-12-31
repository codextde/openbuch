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
  shopware: {
    text: [
      "In Shopware unter Einstellungen › System › Benutzer & Rechte eine Rolle erstellen, mit „Ansehen“ bei Bestellungen und bei Rückerstattungen.",
      "In derselben Rolle unter „Detaillierte Privilegien“ bei order_transaction_capture und order_transaction_capture_refund_position „Lesen“ wählen. Ohne sie nennt Shopware den Betrag einer Teilerstattung nicht.",
      "Unter Einstellungen › System › Integrationen eine Integration mit dieser Rolle anlegen, ohne „Administrator“, und Zugangs-ID und Sicherheitsschlüssel hier eintragen.",
    ],
    adresse: "Wie im Browser, etwa https://shop.beispiel.de. Shopware 6 ab Version 6.5.7, selbst betrieben oder in der Cloud",
    link: { url: "https://docs.shopware.com/de/shopware-6/konfiguration/einstellungen/system/integrationen/", text: "Anleitung von Shopware" },
  },
  epages: {
    text: [
      "In der Verwaltung des Shops „Apps“ öffnen, dort den Reiter „Private Apps“, und eine App hinzufügen.",
      "Als Recht nur orders_read wählen und die Zugangsdaten erzeugen.",
      "Das „Access token“ hier eintragen. Fehlt der Reiter, bietet dein Anbieter eigene Apps in deinem Tarif nicht an: Frag dort nach.",
    ],
    adresse: "Adresse der Verwaltung (…/epages/meinshop.admin) oder der Schnittstelle (…/rs/shops/meinshop). So auch bei Strato, IONOS und Telekom",
    link: { url: "https://developer.epages.com/apps/create-custom-app.html", text: "Anleitung von ePages" },
  },
} as const;
