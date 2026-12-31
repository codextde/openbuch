-- „Meine Unterlagen“: Ein Zugang sieht die eigenen Entgeltabrechnungen und Bescheinigungen, sonst gibt ihm diese Zeile nichts. Je Zugang
-- ein Mitarbeiter und umgekehrt; nach `bis` ist Schluss.
CREATE TABLE openbuch_mitarbeiter_zugang (
  id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL UNIQUE REFERENCES employees(id) ON DELETE CASCADE,
  bis date,
  angelegt_am timestamptz NOT NULL DEFAULT now()
);

-- Welcher Mitarbeiter mit einer Einladung seinen Zugang bekommt; `id` ist die der Einladung
CREATE TABLE openbuch_mitarbeiter_einladungen (
  id uuid PRIMARY KEY REFERENCES invitations(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  bis date
);

CREATE TRIGGER openbuch_mitarbeiter_zugang_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_mitarbeiter_zugang
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mitarbeiter_zugang_no_truncate BEFORE TRUNCATE ON openbuch_mitarbeiter_zugang
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_mitarbeiter_einladungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_mitarbeiter_einladungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mitarbeiter_einladungen_no_truncate BEFORE TRUNCATE ON openbuch_mitarbeiter_einladungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
