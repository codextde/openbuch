-- Antworten der Kunden auf Angebote, mit Unterschrift und den Rechtstexten, die ihnen dabei vorlagen, und ihre Widerrufe.
-- Alle Tabellen sind nur anhängbar: Sie sind der Nachweis, was wann erklärt wurde.
CREATE TABLE openbuch_legal_texts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('agb', 'widerruf')),
  version integer NOT NULL CHECK (version > 0),
  -- Text oder PDF; beides leer heißt: ab hier gilt keiner mehr
  body text NOT NULL DEFAULT '',
  filename text,
  sha256 text,
  size integer,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_legal_texts_version UNIQUE (kind, version),
  CONSTRAINT openbuch_legal_texts_one_form CHECK (num_nonnulls(filename, sha256, size) IN (0, 3) AND (sha256 IS NULL OR body = ''))
);
CREATE TRIGGER openbuch_legal_texts_append_only BEFORE UPDATE OR DELETE ON openbuch_legal_texts
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_legal_texts_audit AFTER INSERT ON openbuch_legal_texts
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_legal_texts_no_truncate BEFORE TRUNCATE ON openbuch_legal_texts
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

CREATE TABLE openbuch_quote_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES quotes (id),
  -- Leer bei einer Unterschrift vor Ort
  link_id uuid REFERENCES openbuch_document_links (id),
  channel text NOT NULL CHECK (channel IN ('online', 'vor_ort')),
  answer text NOT NULL CHECK (answer IN ('angenommen', 'abgelehnt')),
  name text NOT NULL CHECK (btrim(name) <> ''),
  place text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  customer_type text CHECK (customer_type IN ('privat', 'unternehmen')),
  reason text NOT NULL DEFAULT '',
  choices integer[] NOT NULL DEFAULT '{}',
  gross bigint NOT NULL,
  currency text NOT NULL,
  -- SHA-256 des Angebots-PDF, das dem Kunden vorlag
  quote_pruefwert text NOT NULL,
  terms_id uuid REFERENCES openbuch_legal_texts (id),
  withdrawal_id uuid REFERENCES openbuch_legal_texts (id),
  early_start boolean NOT NULL DEFAULT false,
  signed boolean NOT NULL DEFAULT false,
  ip text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT '',
  -- Angebot mit angehängter Seite über die Annahme, im Dokumentenspeicher
  filename text,
  sha256 text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_quote_answers_channel CHECK ((channel = 'online') = (link_id IS NOT NULL)),
  CONSTRAINT openbuch_quote_answers_file CHECK (num_nonnulls(filename, sha256) = CASE answer WHEN 'angenommen' THEN 2 ELSE 0 END)
);
CREATE INDEX openbuch_quote_answers_quote ON openbuch_quote_answers (quote_id, created_at DESC);
CREATE TRIGGER openbuch_quote_answers_append_only BEFORE UPDATE OR DELETE ON openbuch_quote_answers
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_quote_answers_audit AFTER INSERT ON openbuch_quote_answers
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_quote_answers_no_truncate BEFORE TRUNCATE ON openbuch_quote_answers
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Widerruf eines online geschlossenen Vertrags (§ 356a BGB). scope nennt den Teil, leer = der ganze Vertrag
CREATE TABLE openbuch_quote_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  answer_id uuid NOT NULL REFERENCES openbuch_quote_answers (id),
  name text NOT NULL CHECK (btrim(name) <> ''),
  email text NOT NULL CHECK (btrim(email) <> ''),
  scope text NOT NULL DEFAULT '',
  ip text NOT NULL DEFAULT '',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_quote_withdrawals_answer ON openbuch_quote_withdrawals (answer_id, created_at);
-- Den ganzen Vertrag widerruft man nur einmal
CREATE UNIQUE INDEX openbuch_quote_withdrawals_whole ON openbuch_quote_withdrawals (answer_id) WHERE scope = '';
CREATE TRIGGER openbuch_quote_withdrawals_append_only BEFORE UPDATE OR DELETE ON openbuch_quote_withdrawals
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_quote_withdrawals_audit AFTER INSERT ON openbuch_quote_withdrawals
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_quote_withdrawals_no_truncate BEFORE TRUNCATE ON openbuch_quote_withdrawals
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

DO $do$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    format('SELECT %L::text[]', haben_audited_append_only_tables() || ARRAY['openbuch_legal_texts', 'openbuch_quote_answers', 'openbuch_quote_withdrawals'])
  );
END
$do$;
