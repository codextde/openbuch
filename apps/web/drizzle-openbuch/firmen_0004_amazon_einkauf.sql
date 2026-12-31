-- Amazon Business: OpenBuch holt täglich die Rechnungen zu den eigenen Einkäufen als Belege unter „Zu prüfen“
CREATE TABLE openbuch_amazon_einkauf (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- Client-ID, Client-Secret und Refresh-Token; NULL: getrennt, die Einkäufe bleiben
  ciphertext bytea,
  key_hint text NOT NULL DEFAULT '',
  -- Erster Tag, dessen Einkäufe OpenBuch holt
  ab date NOT NULL,
  -- Fester Lieferant für alle Belege; NULL: der Verkäufer laut Amazon
  contact_id uuid REFERENCES contacts (id) ON DELETE SET NULL,
  -- Bis hierher sind die Umsätze gelesen
  stand timestamptz NOT NULL,
  letzter_abruf timestamptz,
  letzter_fehler text NOT NULL DEFAULT '',
  -- Gesetzt, solange ein Lauf arbeitet; nach einer Stunde gilt er als abgebrochen
  laeuft_seit timestamptz,
  angelegt_am timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_amazon_einkauf_contact ON openbuch_amazon_einkauf (contact_id);
CREATE TRIGGER openbuch_amazon_einkauf_audit AFTER INSERT OR DELETE OR UPDATE OF ciphertext, ab, contact_id
  ON openbuch_amazon_einkauf FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_amazon_einkauf_no_truncate BEFORE TRUNCATE ON openbuch_amazon_einkauf FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
-- Je Lieferung einer Bestellung eine Rechnung, dazu je Erstattung eine Gutschrift. Der eindeutige Schlüssel sorgt dafür, dass keine zweimal kommt
CREATE TABLE openbuch_amazon_einkaeufe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bestellung text NOT NULL,
  sendung text NOT NULL,
  posten text NOT NULL,
  art text NOT NULL CHECK (art IN ('rechnung', 'gutschrift')),
  -- Bei einer Gutschrift der Umsatz bei Amazon: Eine Lieferung kann mehrere haben
  umsatz text NOT NULL DEFAULT '',
  marktplatz text NOT NULL,
  rechnungsnummer text,
  verkaeufer text NOT NULL DEFAULT '',
  brutto bigint NOT NULL,
  waehrung text NOT NULL,
  tag date NOT NULL,
  status text NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'angefordert', 'uebernommen', 'vorhanden', 'fehlt')),
  -- Report bei Amazon, solange er entsteht
  report_id text,
  versuche smallint NOT NULL DEFAULT 0,
  naechster_versuch timestamptz NOT NULL DEFAULT now(),
  grund text NOT NULL DEFAULT '',
  document_id uuid REFERENCES documents (id) ON DELETE SET NULL,
  angelegt_am timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bestellung, sendung, art, umsatz),
  CHECK ((status = 'angefordert') = (report_id IS NOT NULL))
);
CREATE INDEX openbuch_amazon_einkaeufe_offen ON openbuch_amazon_einkaeufe (naechster_versuch) WHERE status IN ('offen', 'angefordert');
CREATE INDEX openbuch_amazon_einkaeufe_tag ON openbuch_amazon_einkaeufe (tag DESC);
CREATE INDEX openbuch_amazon_einkaeufe_document ON openbuch_amazon_einkaeufe (document_id);
