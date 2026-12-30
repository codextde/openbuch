-- Sperre je Browser: Nach zehn Minuten ohne Benutzung gilt die Sitzung nicht mehr, bis sich die Person dort neu anmeldet
CREATE TABLE openbuch_app_sperren (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  geraet text NOT NULL DEFAULT '' CHECK (length(geraet) <= 120),
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  -- Sitzung, die dieser Browser gerade benutzt, und die letzte Bedienung darin
  session_id text UNIQUE REFERENCES session(id) ON DELETE SET NULL,
  aktiv_at timestamptz NOT NULL DEFAULT now()
);
-- Ohne UPDATE: Jede Bedienung schreibt nur `aktiv_at`, jede Anmeldung nur `session_id`
CREATE TRIGGER openbuch_app_sperren_audit AFTER INSERT OR DELETE ON openbuch_app_sperren
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_app_sperren_truncate BEFORE TRUNCATE ON openbuch_app_sperren
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Belege, die der Lauf der Benachrichtigungen schon angesehen hat; nach 30 Tagen gelöscht, ohne Audit
CREATE TABLE openbuch_benachrichtigung_belege (
  id uuid PRIMARY KEY,
  gesehen_at timestamptz NOT NULL DEFAULT now()
);

-- Wie oft ein Abruf ohne eigenes Protokoll nacheinander gescheitert ist, ohne Audit
CREATE TABLE openbuch_abruf_stoerungen (
  quelle text PRIMARY KEY,
  seit_at timestamptz NOT NULL,
  zuletzt_at timestamptz NOT NULL,
  versuche integer NOT NULL
);
