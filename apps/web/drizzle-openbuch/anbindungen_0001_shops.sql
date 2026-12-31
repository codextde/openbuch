-- Webshops: Shopware 6 und ePages neben WooCommerce und Shopify, auch als Abruf auf ein eigenes Verrechnungskonto
ALTER TABLE openbuch_shops DROP CONSTRAINT openbuch_shops_anbieter_check;
ALTER TABLE openbuch_shops ADD CONSTRAINT openbuch_shops_anbieter_check CHECK (anbieter IN ('woocommerce', 'shopify', 'shopware', 'epages'));
--> statement-breakpoint
ALTER TABLE abruf_laeufe DROP CONSTRAINT abruf_laeufe_anbieter;
ALTER TABLE abruf_laeufe ADD CONSTRAINT abruf_laeufe_anbieter
  CHECK (anbieter IN ('amazon', 'etsy', 'paypal', 'stripe', 'ebay', 'bank', 'wechselkurse', 'mollie', 'sumup', 'gocardless', 'shopify', 'woocommerce', 'shopware', 'epages'));
