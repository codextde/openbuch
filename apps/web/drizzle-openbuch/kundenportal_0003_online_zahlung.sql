-- Online bezahlen über das eigene Konto des Nutzers bei einem Zahlungsdienstleister. Der Zugang liegt verschlüsselt in ciphertext.
CREATE TABLE openbuch_payment_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  by_default boolean NOT NULL DEFAULT true,
  print_code boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_payment_settings_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_payment_settings
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_payment_settings_no_truncate BEFORE TRUNCATE ON openbuch_payment_settings
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

CREATE TABLE openbuch_payment_providers (
  provider text PRIMARY KEY CHECK (provider IN ('stripe', 'mollie', 'paypal')),
  account_id text NOT NULL,
  account_name text NOT NULL DEFAULT '',
  key_hint text NOT NULL DEFAULT '',
  ciphertext bytea NOT NULL,
  methods text[] NOT NULL DEFAULT '{}',
  notes text[] NOT NULL DEFAULT '{}',
  checked_at timestamptz NOT NULL DEFAULT now(),
  last_error text NOT NULL DEFAULT '',
  last_error_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_payment_providers_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_payment_providers
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_payment_providers_no_truncate BEFORE TRUNCATE ON openbuch_payment_providers
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Eigene Wahl je Rechnung, sonst gilt die Vorgabe; invoices ist nach dem Festschreiben gesperrt
CREATE TABLE openbuch_invoice_payment_options (
  invoice_id uuid PRIMARY KEY REFERENCES invoices (id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_invoice_payment_options_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_invoice_payment_options
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_invoice_payment_options_no_truncate BEFORE TRUNCATE ON openbuch_invoice_payment_options
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Jede Zahlung, die ein Kunde über einen Link begonnen hat. Gebucht wird erst der Umsatz im Konto des Dienstleisters
-- (transaction_id). Bis cleared gesetzt ist, zählt eine bezahlte Zahlung als eingegangen: Der Kunde zahlt sie nicht noch einmal,
-- und niemand mahnt sie an. cleared_from ist die Summe der Zahlungen auf der Rechnung, ab der auch diese zugeordnet sein muss
CREATE TABLE openbuch_payment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices (id),
  link_id uuid NOT NULL REFERENCES openbuch_document_links (id),
  provider text NOT NULL CHECK (provider IN ('stripe', 'mollie', 'paypal')),
  account_id text NOT NULL,
  amount bigint NOT NULL CHECK (amount >= 50),
  currency text NOT NULL DEFAULT 'EUR' CHECK (currency = 'EUR'),
  discount bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
  status text NOT NULL DEFAULT 'offen' CHECK (status IN ('offen', 'in_bearbeitung', 'bezahlt', 'fehlgeschlagen', 'abgelaufen')),
  provider_ref text,
  method text NOT NULL DEFAULT '',
  booking_ref text,
  failure text NOT NULL DEFAULT '',
  settled boolean NOT NULL DEFAULT false,
  transaction_id uuid REFERENCES bank_transactions (id),
  booking_error text NOT NULL DEFAULT '',
  refunded bigint NOT NULL DEFAULT 0 CHECK (refunded >= 0),
  cleared text CHECK (cleared IN ('gebucht', 'zugeordnet', 'erstattet')),
  cleared_from bigint,
  expires_at timestamptz NOT NULL,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref),
  CONSTRAINT openbuch_payment_requests_paid CHECK ((status = 'bezahlt') = (paid_at IS NOT NULL)),
  CONSTRAINT openbuch_payment_requests_cleared CHECK (status = 'bezahlt' OR (cleared IS NULL AND cleared_from IS NULL AND refunded = 0)),
  CONSTRAINT openbuch_payment_requests_booked CHECK (transaction_id IS NULL OR cleared IS NOT DISTINCT FROM 'gebucht'),
  CONSTRAINT openbuch_payment_requests_running_open CHECK (NOT (settled AND status IN ('offen', 'in_bearbeitung')))
);
-- Höchstens eine offene Seite zum Bezahlen je Rechnung: Zwei Klicks oder zwei Fenster zahlen nicht doppelt
CREATE UNIQUE INDEX openbuch_payment_requests_open ON openbuch_payment_requests (invoice_id) WHERE status = 'offen';
CREATE INDEX openbuch_payment_requests_uncleared ON openbuch_payment_requests (invoice_id) WHERE status = 'bezahlt' AND cleared IS NULL;
CREATE INDEX openbuch_payment_requests_invoice ON openbuch_payment_requests (invoice_id, created_at);
CREATE INDEX openbuch_payment_requests_link ON openbuch_payment_requests (link_id);
CREATE INDEX openbuch_payment_requests_transaction ON openbuch_payment_requests (transaction_id);
CREATE TRIGGER openbuch_payment_requests_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_payment_requests
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_payment_requests_no_truncate BEFORE TRUNCATE ON openbuch_payment_requests
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Betrag, Rechnung und Konto stehen fest, eine bezahlte Zahlung bleibt bezahlt, eine zugeordnete zugeordnet, und keine verschwindet
CREATE FUNCTION haben_openbuch_payment_request_fixed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Online-Zahlung % lässt sich nicht löschen', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.invoice_id, NEW.link_id, NEW.provider, NEW.account_id, NEW.amount, NEW.currency, NEW.discount, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.invoice_id, OLD.link_id, OLD.provider, OLD.account_id, OLD.amount, OLD.currency, OLD.discount, OLD.created_at)
     OR (OLD.provider_ref IS NOT NULL AND NEW.provider_ref IS DISTINCT FROM OLD.provider_ref)
     OR (OLD.status = 'bezahlt' AND (NEW.status, NEW.paid_at) IS DISTINCT FROM (OLD.status, OLD.paid_at))
     OR (OLD.cleared_from IS NOT NULL AND NEW.cleared_from IS DISTINCT FROM OLD.cleared_from)
     OR (OLD.cleared IS NOT NULL AND (NEW.cleared, NEW.transaction_id) IS DISTINCT FROM (OLD.cleared, OLD.transaction_id)) THEN
    RAISE EXCEPTION 'Online-Zahlung % lässt sich so nicht ändern', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_payment_requests_fixed BEFORE UPDATE OR DELETE ON openbuch_payment_requests
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_payment_request_fixed();
