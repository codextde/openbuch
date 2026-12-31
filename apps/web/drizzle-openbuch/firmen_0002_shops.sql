-- Webshops (WooCommerce, Shopify): Bestellungen und Erstattungen werden Rechnungen, Korrekturen oder Sammelbelege. Der Zugang liegt
-- verschlüsselt in ciphertext; ohne ihn ist der Shop getrennt, die übernommenen Vorgänge bleiben und verhindern doppelte.
CREATE TABLE openbuch_shops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  anbieter text NOT NULL CHECK (anbieter IN ('woocommerce', 'shopify')),
  name text NOT NULL CHECK (btrim(name) <> ''),
  adresse text NOT NULL,
  ciphertext bytea,
  key_hint text NOT NULL DEFAULT '',
  -- Erster Tag, ab dem bezahlte Bestellungen übernommen werden; ältere lässt der Abruf liegen
  ab date NOT NULL,
  belegart text NOT NULL CHECK (belegart IN ('rechnung', 'sammel', 'shop')),
  zeitpunkt text NOT NULL DEFAULT 'zahlung' CHECK (zeitpunkt IN ('zahlung', 'versand')),
  leistung text NOT NULL DEFAULT 'ware' CHECK (leistung IN ('ware', 'digital')),
  senden boolean NOT NULL DEFAULT false,
  -- Verbindung, die Zahlungen, Gebühren und Auszahlungen auf ein eigenes Verrechnungskonto holt
  psp_connection_id uuid REFERENCES psp_connections (id) ON DELETE SET NULL,
  stand timestamptz NOT NULL,
  letzter_abruf timestamptz,
  -- Gesetzt, solange ein Lauf den Shop hat; nach einer Stunde gilt er als abgebrochen
  laeuft_seit timestamptz,
  letzter_fehler text NOT NULL DEFAULT '',
  angelegt_am timestamptz NOT NULL DEFAULT now(),
  UNIQUE (anbieter, adresse)
);
CREATE TRIGGER openbuch_shops_audit AFTER INSERT OR DELETE OR UPDATE OF name, adresse, ciphertext, ab, belegart, zeitpunkt, leistung, senden, psp_connection_id
  ON openbuch_shops FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_shops_no_truncate BEFORE TRUNCATE ON openbuch_shops FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
CREATE TABLE openbuch_shop_vorgaenge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES openbuch_shops (id),
  art text NOT NULL CHECK (art IN ('bestellung', 'erstattung')),
  -- Kennung beim Shop; bestellung ist bei einer Erstattung die der Bestellung
  extern_id text NOT NULL,
  bestellung text NOT NULL,
  nummer text NOT NULL,
  tag date NOT NULL,
  brutto bigint NOT NULL,
  waehrung text NOT NULL,
  land text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'klaeren', 'gebucht', 'uebergangen')),
  grund text NOT NULL DEFAULT '',
  -- Zuletzt abgehakter Hinweis an einem gebuchten Vorgang; derselbe kommt nicht wieder
  erledigt text NOT NULL DEFAULT '',
  -- Entscheidungen des Nutzers: auf welchen Satz eine Erstattung entfällt, und ob ein gemeldeter Zeitraum sich ändern darf
  freigabe text CHECK (freigabe IN ('anteilig', 'satz_19', 'satz_7')),
  trotz_meldung boolean NOT NULL DEFAULT false,
  invoice_id uuid REFERENCES invoices (id) ON DELETE SET NULL,
  transaction_id uuid REFERENCES bank_transactions (id) ON DELETE SET NULL,
  zahlung_fehler text NOT NULL DEFAULT '',
  erfasst_am timestamptz NOT NULL DEFAULT now(),
  geaendert_am timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, art, extern_id)
);
CREATE INDEX openbuch_shop_vorgaenge_status ON openbuch_shop_vorgaenge (shop_id, status);
CREATE INDEX openbuch_shop_vorgaenge_invoice ON openbuch_shop_vorgaenge (invoice_id);
CREATE INDEX openbuch_shop_vorgaenge_transaction ON openbuch_shop_vorgaenge (transaction_id);
CREATE TRIGGER openbuch_shop_vorgaenge_audit AFTER INSERT OR DELETE OR UPDATE OF status, freigabe, trotz_meldung, invoice_id, transaction_id, brutto
  ON openbuch_shop_vorgaenge FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_shop_vorgaenge_no_truncate BEFORE TRUNCATE ON openbuch_shop_vorgaenge FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
-- Inhalt eines Vorgangs, bis er gebucht ist: mit Name und Anschrift des Kunden, deshalb ohne Protokoll und danach gelöscht
CREATE TABLE openbuch_shop_daten (
  vorgang_id uuid PRIMARY KEY REFERENCES openbuch_shop_vorgaenge (id) ON DELETE CASCADE,
  daten jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE abruf_laeufe DROP CONSTRAINT abruf_laeufe_anbieter;
ALTER TABLE abruf_laeufe ADD CONSTRAINT abruf_laeufe_anbieter
  CHECK (anbieter IN ('amazon', 'etsy', 'paypal', 'stripe', 'ebay', 'bank', 'wechselkurse', 'mollie', 'sumup', 'gocardless', 'shopify', 'woocommerce'));
