-- Artikel: Produkt oder Dienstleistung, GTIN und Einkaufspreis (netto je Einheit, Zehntausendstel wie unit_price_exact).
-- Vorhandene Artikel ordnet ihre Einheit zu, danach wählt man die Art am Artikel.
ALTER TABLE articles
  ADD COLUMN kind text NOT NULL DEFAULT 'dienstleistung' CHECK (kind IN ('produkt', 'dienstleistung')),
  ADD COLUMN gtin text NOT NULL DEFAULT '' CHECK (gtin ~ '^([0-9]{8}|[0-9]{12,14})?$'),
  ADD COLUMN purchase_price_exact bigint CHECK (purchase_price_exact >= 0);
UPDATE articles SET kind = 'produkt'
WHERE lower(unit) NOT IN ('std.', 'std', 'h', 'stunde', 'stunden', 'min', 'min.', 'tag', 'tage', 'monat', 'monate', 'jahr', 'jahre', 'psch.', 'pauschal', 'km');

-- GTIN der Position (BT-157), übernommen vom Artikel; fest mit der Rechnung wie die übrigen Angaben
ALTER TABLE openbuch_invoice_line_extras ADD COLUMN gtin text CHECK (gtin ~ '^([0-9]{8}|[0-9]{12,14})$');
