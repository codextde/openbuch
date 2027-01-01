-- Pliant im Protokoll der Abrufe
ALTER TABLE abruf_laeufe DROP CONSTRAINT abruf_laeufe_anbieter;
ALTER TABLE abruf_laeufe ADD CONSTRAINT abruf_laeufe_anbieter
  CHECK (anbieter IN ('amazon', 'etsy', 'paypal', 'stripe', 'ebay', 'bank', 'wechselkurse', 'mollie', 'sumup', 'gocardless', 'shopify', 'woocommerce', 'shopware', 'epages', 'klarna', 'pleo', 'pliant'));
