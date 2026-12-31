/*
 * Webshops: Bestellungen und Erstattungen aus WooCommerce, Shopify, Shopware und ePages werden Rechnungen, Korrekturen oder Sammelbelege; ihre Zahlungen
 * auf dem Verrechnungskonto ordnet das Modul zu. Den Abruf des Kontos selbst macht zahlungsdienstleister.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { entscheidungSchema, shopUebersicht, vorgangEntscheiden } from "./ansicht.ts";
export { runDueShops, shopAbgleichen } from "./lauf.ts";
export { shopSchema, shopSpeichern, shopTrennen } from "./verbindung.ts";
