-- Mollie, SumUp und GoCardless im Abrufprotokoll; die übrigen Anbieter wie in Habens 0514_abruf_laeufe
ALTER TABLE abruf_laeufe DROP CONSTRAINT abruf_laeufe_anbieter;
--> statement-breakpoint
ALTER TABLE abruf_laeufe ADD CONSTRAINT abruf_laeufe_anbieter
  CHECK (anbieter in ('amazon', 'etsy', 'paypal', 'stripe', 'ebay', 'bank', 'wechselkurse', 'mollie', 'sumup', 'gocardless'));
