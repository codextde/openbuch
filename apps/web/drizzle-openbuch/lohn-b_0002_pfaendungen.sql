-- Lohnpfändungen, Abtretungen und Insolvenz je Person (docs/lohn-pfaendung.md). Was schon einbehalten ist, steht in den Abrechnungen.
CREATE TABLE openbuch_pfaendungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('pfaendung', 'unterhalt', 'abtretung', 'insolvenz')),
  glaeubiger text NOT NULL CHECK (glaeubiger <> ''),
  aktenzeichen text NOT NULL DEFAULT '',
  zugestellt_am date NOT NULL,
  ab date NOT NULL CHECK (extract(day FROM ab) = 1),
  bis date CHECK (extract(day FROM bis) = 1 AND bis >= ab),
  forderung bigint CHECK (forderung > 0),
  unterhaltspflichten integer NOT NULL DEFAULT 0 CHECK (unterhaltspflichten BETWEEN 0 AND 5),
  freibetrag bigint CHECK (freibetrag >= 0),
  betrag bigint CHECK (betrag > 0),
  iban text NOT NULL DEFAULT '',
  zweck text NOT NULL DEFAULT '',
  erklaert_am date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_pfaendungen_person ON openbuch_pfaendungen (employee_id);

CREATE TRIGGER openbuch_pfaendungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_pfaendungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_pfaendungen_no_truncate BEFORE TRUNCATE ON openbuch_pfaendungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
