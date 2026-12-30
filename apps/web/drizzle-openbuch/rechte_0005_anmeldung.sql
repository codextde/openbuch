-- Zweite, bestätigte Adresse je Zugang für Sicherheitshinweise und ein vergessenes Passwort
CREATE TABLE openbuch_zweitadressen (
  id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (length(email) <= 200),
  bestaetigt_at timestamptz NOT NULL DEFAULT now()
);

-- Einmalige Links an eine E-Mail-Adresse; gespeichert ist nur der SHA-256 des Tokens
CREATE TABLE openbuch_konto_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('passwort', 'email', 'email-zurueck', 'zweitadresse')),
  -- Neue oder, bei „email-zurueck“, bisherige Adresse
  email text NOT NULL CHECK (length(email) <= 200),
  ablauf_at timestamptz NOT NULL,
  eingeloest_at timestamptz,
  erstellt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_konto_links_person ON openbuch_konto_links (user_id, art, erstellt_at);

-- Browser, in denen der zweite Faktor nach dem Passwort bis zum Ablauf entfällt
CREATE TABLE openbuch_vertraute_browser (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  geraet text NOT NULL DEFAULT '' CHECK (length(geraet) <= 120),
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  zuletzt_at timestamptz NOT NULL DEFAULT now(),
  ablauf_at timestamptz NOT NULL
);
CREATE INDEX openbuch_vertraute_browser_person ON openbuch_vertraute_browser (user_id);

-- Sicherheitshinweise, die noch zu senden sind. Sie entstehen aus dem Änderungsprotokoll, `bis_seq` ist der letzte
-- ausgewertete Eintrag; beides ohne Audit-Trigger, sonst schriebe jeder Lauf ins Protokoll
CREATE TABLE openbuch_sicherheitsmails (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  an text NOT NULL,
  betreff text NOT NULL,
  text text NOT NULL,
  versuche integer NOT NULL DEFAULT 0,
  naechster_at timestamptz NOT NULL DEFAULT now(),
  erstellt_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE openbuch_sicherheit_stand (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  bis_seq bigint NOT NULL
);
INSERT INTO openbuch_sicherheit_stand (id, bis_seq) SELECT 1, coalesce(max(seq), 0) FROM audit_log;

ALTER TABLE openbuch_sicherheit ADD COLUMN passwort_online boolean NOT NULL DEFAULT false;

CREATE TRIGGER openbuch_zweitadressen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_zweitadressen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zweitadressen_truncate BEFORE TRUNCATE ON openbuch_zweitadressen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_konto_links_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_konto_links
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_konto_links_truncate BEFORE TRUNCATE ON openbuch_konto_links
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
-- Ohne UPDATE: Jede Anmeldung schreibt nur `zuletzt_at`
CREATE TRIGGER openbuch_vertraute_browser_audit AFTER INSERT OR DELETE ON openbuch_vertraute_browser
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_vertraute_browser_truncate BEFORE TRUNCATE ON openbuch_vertraute_browser
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
-- Passkeys standen bisher nicht im Änderungsprotokoll. Ohne UPDATE: Jede Anmeldung zählt nur `counter` hoch
CREATE TRIGGER passkey_openbuch_audit AFTER INSERT OR DELETE ON passkey
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
