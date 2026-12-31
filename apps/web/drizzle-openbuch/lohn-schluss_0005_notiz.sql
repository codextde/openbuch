-- Notiz auf der Entgeltabrechnung, je Person und Monat (docs/lohn-abrechnung.md)
CREATE TABLE openbuch_lohnnotizen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  monat date NOT NULL CHECK (extract(day FROM monat) = 1),
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 250),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, monat)
);

CREATE TRIGGER openbuch_lohnnotizen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lohnnotizen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohnnotizen_no_truncate BEFORE TRUNCATE ON openbuch_lohnnotizen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
