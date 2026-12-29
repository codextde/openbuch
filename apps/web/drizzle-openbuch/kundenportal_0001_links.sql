-- Kundenportal: Einstellungen, Links auf festgeschriebene Belege, ihr Protokoll und die Zähler gegen Ausprobieren.
-- Vom Link liegt nur der SHA-256 seines Tokens in der Datenbank.
CREATE TABLE openbuch_portal_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active boolean NOT NULL DEFAULT false,
  base_url text NOT NULL DEFAULT '',
  link_in_mails boolean NOT NULL DEFAULT false,
  valid_days smallint NOT NULL DEFAULT 90 CHECK (valid_days BETWEEN 7 AND 730),
  imprint_url text NOT NULL DEFAULT '',
  privacy_url text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_portal_settings_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_portal_settings
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_portal_settings_no_truncate BEFORE TRUNCATE ON openbuch_portal_settings
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

CREATE TABLE openbuch_document_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('angebot', 'auftragsbestaetigung', 'lieferschein', 'rechnung', 'mahnung')),
  quote_id uuid REFERENCES quotes (id),
  order_confirmation_id uuid REFERENCES order_confirmations (id),
  delivery_note_id uuid REFERENCES delivery_notes (id),
  invoice_id uuid REFERENCES invoices (id),
  dunning_id uuid REFERENCES dunnings (id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  challenge text NOT NULL CHECK (challenge IN ('plz', 'code')),
  origin text NOT NULL CHECK (origin IN ('kopiert', 'mail', 'beleg')),
  recipient text NOT NULL DEFAULT '',
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  locked_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_document_links_one_document CHECK (
    num_nonnulls(quote_id, order_confirmation_id, delivery_note_id, invoice_id, dunning_id) = 1
    AND CASE kind
      WHEN 'angebot' THEN quote_id
      WHEN 'auftragsbestaetigung' THEN order_confirmation_id
      WHEN 'lieferschein' THEN delivery_note_id
      WHEN 'rechnung' THEN invoice_id
      ELSE dunning_id
    END IS NOT NULL
  )
);
CREATE INDEX openbuch_document_links_quote ON openbuch_document_links (quote_id);
CREATE INDEX openbuch_document_links_order_confirmation ON openbuch_document_links (order_confirmation_id);
CREATE INDEX openbuch_document_links_delivery_note ON openbuch_document_links (delivery_note_id);
CREATE INDEX openbuch_document_links_invoice ON openbuch_document_links (invoice_id);
CREATE INDEX openbuch_document_links_dunning ON openbuch_document_links (dunning_id);
CREATE TRIGGER openbuch_document_links_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_document_links
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_document_links_no_truncate BEFORE TRUNCATE ON openbuch_document_links
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Ein Link zeigt für immer auf denselben Beleg, und ein zurückgezogener lebt nicht wieder auf
CREATE FUNCTION haben_openbuch_document_link_fixed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.kind, NEW.quote_id, NEW.order_confirmation_id, NEW.delivery_note_id, NEW.invoice_id, NEW.dunning_id, NEW.token_hash, NEW.challenge, NEW.created_at)
     IS DISTINCT FROM
     (OLD.kind, OLD.quote_id, OLD.order_confirmation_id, OLD.delivery_note_id, OLD.invoice_id, OLD.dunning_id, OLD.token_hash, OLD.challenge, OLD.created_at)
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'Kundenlink % lässt sich nur befristen, sperren oder zurückziehen', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_document_links_fixed BEFORE UPDATE ON openbuch_document_links
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_document_link_fixed();

CREATE TABLE openbuch_document_link_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES openbuch_document_links (id),
  type text NOT NULL CHECK (type IN ('geoeffnet', 'heruntergeladen', 'code_gesendet', 'gesperrt', 'entsperrt', 'zurueckgezogen')),
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_document_link_events_link ON openbuch_document_link_events (link_id, created_at);
CREATE TRIGGER openbuch_document_link_events_append_only BEFORE UPDATE OR DELETE ON openbuch_document_link_events
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_document_link_events_audit AFTER INSERT ON openbuch_document_link_events
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_document_link_events_no_truncate BEFORE TRUNCATE ON openbuch_document_link_events
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Einmalcode statt Postleitzahl; nur sein HMAC, je Link höchstens einer
CREATE TABLE openbuch_portal_codes (
  link_id uuid PRIMARY KEY REFERENCES openbuch_document_links (id),
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL
);

-- Zähler gegen Ausprobieren, kein Geschäftsdatum: Der Schlüssel ist ein HMAC, abgelaufene Fenster löscht die App
CREATE TABLE openbuch_portal_attempts (
  key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  count integer NOT NULL DEFAULT 1
);
CREATE INDEX openbuch_portal_attempts_window ON openbuch_portal_attempts (window_start);

-- Nur anhängbare Tabellen vergleicht „Kette prüfen“ mit dem Audit-Log; die Liste wird ergänzt, nicht ersetzt
DO $do$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    format('SELECT %L::text[]', haben_audited_append_only_tables() || ARRAY['openbuch_document_link_events'])
  );
END
$do$;
