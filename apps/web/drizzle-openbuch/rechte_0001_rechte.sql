-- Rechte je Person: Mitarbeiter bekommen nur, was hier steht; bei der Steuerberatung kommt es zum Lesezugang dazu.
CREATE TABLE openbuch_rechte (
  id text GENERATED ALWAYS AS (user_id || ':' || bereich) STORED,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  bereich text NOT NULL CHECK (bereich ~ '^[a-z][a-z_-]{1,39}$'),
  stufe text NOT NULL CHECK (stufe IN ('lesen', 'bearbeiten')),
  geaendert_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, bereich)
);

-- Rechte und Empfänger einer Einladung. Die Einladung selbst bleibt unverändert, wie sie ist.
CREATE TABLE openbuch_einladungen (
  id uuid PRIMARY KEY REFERENCES invitations(id),
  rechte jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(rechte) = 'object'),
  email text,
  versandt_at timestamptz
);

ALTER TABLE "user" DROP CONSTRAINT user_role;
ALTER TABLE "user" ADD CONSTRAINT user_role CHECK (role IN ('inhaber', 'steuerberatung', 'vertrieb', 'mitarbeiter'));
ALTER TABLE invitations DROP CONSTRAINT invitations_role;
ALTER TABLE invitations ADD CONSTRAINT invitations_role CHECK (role IN ('inhaber', 'steuerberatung', 'vertrieb', 'mitarbeiter'));
ALTER TABLE sso_roles DROP CONSTRAINT sso_roles_role;
ALTER TABLE sso_roles ADD CONSTRAINT sso_roles_role CHECK (role IN ('inhaber', 'steuerberatung', 'vertrieb', 'mitarbeiter'));

-- Zwischen den Rollen ohne Inhaberrechte darf ein Zugang wechseln. Zum Inhaber und vom Inhaber weg weiterhin nicht (0149).
DROP TRIGGER user_role_fixed ON "user";
CREATE TRIGGER user_role_fixed BEFORE UPDATE ON "user"
  FOR EACH ROW
  WHEN (NOT COALESCE(OLD.role IN ('steuerberatung', 'vertrieb', 'mitarbeiter') AND NEW.role IN ('steuerberatung', 'vertrieb', 'mitarbeiter'), false))
  EXECUTE FUNCTION haben_user_role_fixed();

-- Rechte gibt es nur für Rollen, die welche haben können
CREATE FUNCTION haben_openbuch_rechte_rolle() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "user" WHERE id = NEW.user_id AND role IN ('steuerberatung', 'mitarbeiter'))
     AND NOT EXISTS (SELECT 1 FROM sso_roles WHERE user_id = NEW.user_id AND role IN ('steuerberatung', 'mitarbeiter')) THEN
    RAISE EXCEPTION 'Einzelne Rechte gibt es nur für Mitarbeiter und die Steuerberatung' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_rechte_rolle BEFORE INSERT OR UPDATE ON openbuch_rechte
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_rechte_rolle();

-- Jede Änderung an Rechten oder Rolle beendet die Sitzungen der Person, an jedem Weg vorbei. Nur die Rechte aus der eben
-- eingelösten Einladung kommen in die erste Sitzung des neuen Kontos
CREATE FUNCTION haben_openbuch_rechte_sitzungen() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'user' THEN
    DELETE FROM session WHERE user_id = NEW.id;
  ELSIF TG_OP = 'INSERT' AND current_setting('haben.actor', true) = 'system:einladung' THEN
    RETURN NULL;
  ELSE
    DELETE FROM session WHERE user_id = COALESCE(NEW.user_id, OLD.user_id);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER openbuch_rechte_sitzungen AFTER INSERT OR UPDATE OR DELETE ON openbuch_rechte
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_rechte_sitzungen();
CREATE TRIGGER user_openbuch_rolle_sitzungen AFTER UPDATE OF role ON "user"
  FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role)
  EXECUTE FUNCTION haben_openbuch_rechte_sitzungen();

CREATE TRIGGER openbuch_rechte_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_rechte
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_rechte_truncate BEFORE TRUNCATE ON openbuch_rechte
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_einladungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_einladungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_einladungen_truncate BEFORE TRUNCATE ON openbuch_einladungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
