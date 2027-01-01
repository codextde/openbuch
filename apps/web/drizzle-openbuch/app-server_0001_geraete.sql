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
  -- Ob sich die Person beim Verbinden mit Passkey oder zweitem Faktor angemeldet hat
  stark boolean NOT NULL,
  -- Anbieter, über den sie sich dabei angemeldet hat; ohne SSO leer. Mit der Betriebsart endet auch das Gerät
  oidc_issuer text,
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

-- Alle Geräte einer Person in dieser Firma. Mit mehreren Firmen stehen sie in der Zentrale; ohne Token gilt dort keines mehr
CREATE FUNCTION haben_openbuch_app_trennen(person text) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  WITH weg AS (
    UPDATE mcp_tokens SET revoked_at = now()
    WHERE responsible_id = person AND oauth_client_id = '6f70656e-6275-4368-8d61-70702d763031' AND revoked_at IS NULL
    RETURNING id, name
  )
  INSERT INTO token_events (actor, kind, token_id, action, responsible_id)
    SELECT COALESCE(NULLIF(current_setting('haben.actor', true), ''), 'system:app'), 'api', id::text, 'App getrennt: ' || name, person FROM weg;
  DELETE FROM openbuch_app_geraete WHERE user_id = person;
END;
$$;

-- Wie in rechte_0001, dazu die Geräte: Andere Rechte oder eine andere Rolle beenden sie mit den Sitzungen. Erst die Sitzungen, damit eine
-- Verbindung, die im selben Augenblick entsteht, ihre Anmeldung nicht mehr findet (app-geraete.ts)
CREATE OR REPLACE FUNCTION haben_openbuch_rechte_sitzungen() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  person text;
BEGIN
  IF TG_TABLE_NAME = 'user' THEN
    person := NEW.id;
  ELSIF TG_OP = 'INSERT' AND current_setting('haben.actor', true) = 'system:einladung' THEN
    RETURN NULL;
  ELSE
    person := COALESCE(NEW.user_id, OLD.user_id);
  END IF;
  DELETE FROM session WHERE user_id = person;
  PERFORM haben_openbuch_app_trennen(person);
  RETURN NULL;
END;
$$;

-- Sieht jemand seine Unterlagen nicht mehr, endet sein Handy ebenso
CREATE FUNCTION haben_openbuch_unterlagen_geraete() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM haben_openbuch_app_trennen(OLD.id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER openbuch_mitarbeiter_zugang_geraete AFTER DELETE ON openbuch_mitarbeiter_zugang
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_unterlagen_geraete();
