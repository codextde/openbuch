-- OpenBuch-App: Der Inhaber erlaubt sie je Firma; ohne Zeile ist sie aus
CREATE TABLE openbuch_app_einstellung (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  erlaubt boolean NOT NULL DEFAULT false
);
CREATE TRIGGER openbuch_app_einstellung_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_app_einstellung
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_app_einstellung_truncate BEFORE TRUNCATE ON openbuch_app_einstellung
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Verbundene Geräte. Steht wie die Sitzungen mit mehreren Firmen in der Zentrale; `id` ist die Zeile in mcp_tokens der Firma `firma`
CREATE TABLE openbuch_app_geraete (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  firma integer NOT NULL,
  geraet text NOT NULL CHECK (length(geraet) BETWEEN 1 AND 60),
  -- Anmeldung im Browser, mit der die Person zugestimmt hat, und ob sie dabei Passkey oder zweiten Faktor benutzt hat
  angemeldet_at timestamptz NOT NULL,
  stark boolean NOT NULL,
  verbunden_at timestamptz NOT NULL DEFAULT now(),
  zuletzt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_app_geraete_person ON openbuch_app_geraete (user_id);
-- Ohne UPDATE: Jede Benutzung schreibt nur `zuletzt_at`
CREATE TRIGGER openbuch_app_geraete_audit AFTER INSERT OR DELETE ON openbuch_app_geraete
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_app_geraete_truncate BEFORE TRUNCATE ON openbuch_app_geraete
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Einmalcode, mit dem die App ihre Web-Ansicht anmeldet: je Gerät höchstens einer, 60 Sekunden, nur als Hash. Ohne Audit
CREATE TABLE openbuch_app_codes (
  geraet_id uuid PRIMARY KEY REFERENCES openbuch_app_geraete(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  ziel text NOT NULL,
  ablauf_at timestamptz NOT NULL
);

-- Sitzung der Web-Ansicht: endet mit dem Gerät
ALTER TABLE session ADD COLUMN openbuch_geraet_id uuid REFERENCES openbuch_app_geraete(id) ON DELETE CASCADE;
CREATE INDEX openbuch_session_geraet ON session (openbuch_geraet_id) WHERE openbuch_geraet_id IS NOT NULL;

-- Zuletzt getauschtes Refresh-Token je Gerät: Ging die Antwort verloren, darf die App es kurz noch einmal einlösen. Ohne Audit
CREATE TABLE openbuch_app_erneuerungen (
  token_id uuid PRIMARY KEY REFERENCES mcp_tokens(id) ON DELETE CASCADE,
  vorher_hash text NOT NULL,
  erneuert_at timestamptz NOT NULL,
  benutzt boolean NOT NULL DEFAULT false
);
