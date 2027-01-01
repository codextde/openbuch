-- Firmenkarten über die API des Anbieters. Je Konto dort: wie OpenBuch das Vorzeichen seiner Beträge liest, sobald ein Mensch das
-- bestätigt hat, die offene Rückfrage dazu und das zuletzt genannte Guthaben. Bleibt beim Trennen stehen, damit dieselbe Antwort nach
-- dem neuen Verbinden gilt.
CREATE TABLE openbuch_karten_konten (
  anbieter text NOT NULL,
  -- Kennung beim Anbieter, wie psp_connections.account_id
  konto text NOT NULL,
  lesart text CHECK (lesart IN ('minus', 'plus', 'ohne')),
  bestaetigt_am timestamptz,
  bestaetigt_von text,
  -- die neuesten Buchungen mit der vorgeschlagenen Richtung, solange die Antwort aussteht
  frage jsonb,
  saldo bigint,
  saldo_am timestamptz,
  -- Belege, die bis dahin hochgeladen wurden, sind geholt oder mit Grund ausgelassen
  belege_bis timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (anbieter, konto)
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
