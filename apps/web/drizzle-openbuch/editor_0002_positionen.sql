-- Preis und Texte des Artikels, als die Position ihn übernahm: Daran sieht ein Entwurf, dass sich der Artikel seither geändert hat
ALTER TABLE openbuch_invoice_line_extras ADD COLUMN article_state jsonb;
ALTER TABLE openbuch_quote_line_extras ADD COLUMN article_state jsonb;

-- Textbausteine auch für Textzeilen zwischen den Positionen; ein Standard je Belegart sind sie nicht
ALTER TABLE text_blocks DROP CONSTRAINT text_blocks_kind;
ALTER TABLE text_blocks ADD CONSTRAINT text_blocks_kind CHECK (kind IN ('kopf', 'fuss', 'zeile'));
ALTER TABLE text_blocks ADD CONSTRAINT openbuch_text_blocks_zeile CHECK (kind <> 'zeile' OR standard_fuer IS NULL);
