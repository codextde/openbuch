-- Was eine Meldung an die Sozialversicherung auslöst und weder in Stammdaten noch in Abrechnungen steht; angaben: Einsatzort einer Entsendung, Teilzeit in der Elternzeit
CREATE TABLE openbuch_sv_anlaesse (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('leistung', 'elternzeit', 'dienst', 'unbezahlt', 'systemwechsel', 'a1')),
  von date NOT NULL,
  bis date CHECK (bis >= von),
  angaben jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_sv_anlaesse_employee ON openbuch_sv_anlaesse (employee_id, von);

-- Bewusst nicht abgegeben, mit Grund; eine Rücknahme ist eine neue Zeile
CREATE TABLE openbuch_sv_verzichte (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gegenstand text NOT NULL,
  titel text NOT NULL,
  datum date NOT NULL,
  grund text NOT NULL DEFAULT '',
  revokes_id uuid UNIQUE REFERENCES openbuch_sv_verzichte (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_sv_verzichte_gegenstand ON openbuch_sv_verzichte (gegenstand);

CREATE TRIGGER openbuch_sv_anlaesse_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_sv_anlaesse
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_sv_anlaesse_no_truncate BEFORE TRUNCATE ON openbuch_sv_anlaesse
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_sv_verzichte_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_sv_verzichte
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_sv_verzichte_append_only BEFORE UPDATE OR DELETE ON openbuch_sv_verzichte
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_sv_verzichte_no_truncate BEFORE TRUNCATE ON openbuch_sv_verzichte
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
