-- Firmenkarten über die API des Anbieters. Je Konto dort: das Guthaben, an dem OpenBuch alles prüft, und welche Lesart der Beträge es
-- belegt hat. Bleibt beim Trennen stehen, damit nach dem neuen Verbinden alles weitergilt.
CREATE TABLE openbuch_karten_konten (
  anbieter text NOT NULL,
  -- Kennung beim Anbieter, wie psp_connections.account_id
  konto text NOT NULL,
  -- was nach den bisherigen Abrufen noch möglich ist (packages/import/src/openbuch/karten-lesart.ts); eine allein ist belegt
  lesarten text[] NOT NULL DEFAULT '{minus,plus,art}' CHECK (cardinality(lesarten) > 0 AND lesarten <@ '{minus,plus,art}'),
  -- zuletzt genanntes Guthaben
  saldo bigint,
  saldo_am timestamptz,
  -- das erste: Was bis dahin gelesen war, steckte schon darin
  erstes_guthaben bigint,
  erstes_am timestamptz,
  -- erster Tag des Abrufs; geht nur zurück
  erster_tag date,
  -- Anfangsbestand, den OpenBuch aus dem ersten Guthaben errechnet hat. Nur diesen passt es an
  anfang_tag date,
  anfang_betrag bigint,
  -- Belege, die bis dahin hochgeladen wurden, sind geholt oder mit Grund ausgelassen
  belege_bis timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (anbieter, konto),
  CHECK ((erstes_guthaben IS NULL) = (erstes_am IS NULL))
);
CREATE TRIGGER openbuch_karten_konten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_karten_konten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_karten_konten_no_truncate BEFORE TRUNCATE ON openbuch_karten_konten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Schon geholte Belegdateien eines Anbieters: Eine gelöschte kommt nicht wieder, auch nicht nach Trennen und neu Verbinden
CREATE TABLE openbuch_anbieter_belege (
  anbieter text NOT NULL,
  datei_id text NOT NULL,
  buchung_id text NOT NULL,
  name text NOT NULL,
  document_id uuid REFERENCES documents (id) ON DELETE SET NULL,
  -- warum die Datei kein Beleg wurde, etwa ein Format, das OpenBuch nicht annimmt
  hinweis text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (anbieter, datei_id)
);
CREATE INDEX openbuch_anbieter_belege_beleg ON openbuch_anbieter_belege (document_id);
CREATE TRIGGER openbuch_anbieter_belege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_anbieter_belege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_anbieter_belege_no_truncate BEFORE TRUNCATE ON openbuch_anbieter_belege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Pleo im Protokoll der Abrufe
ALTER TABLE abruf_laeufe DROP CONSTRAINT abruf_laeufe_anbieter;
ALTER TABLE abruf_laeufe ADD CONSTRAINT abruf_laeufe_anbieter
  CHECK (anbieter IN ('amazon', 'etsy', 'paypal', 'stripe', 'ebay', 'bank', 'wechselkurse', 'mollie', 'sumup', 'gocardless', 'shopify', 'woocommerce', 'shopware', 'epages', 'klarna', 'pleo'));
