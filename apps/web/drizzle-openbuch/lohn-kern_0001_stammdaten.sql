-- Abrechnungen mit Sozialversicherung (Stufe C) wieder zulassen: Die Sperre aus 0507 fällt weg, die zugehörige Prüfung
-- steht in funktionen/haben_check_payslip.sql. Entwürfe von vor der Sperre bleiben und lassen sich wieder rechnen,
-- festschreiben oder löschen.
DROP TRIGGER employees_stufe_c ON employees;
DROP TRIGGER payslips_stufe_c ON payslips;
DROP TRIGGER payslip_cancellations_stufe_c ON payslip_cancellations;
DROP FUNCTION haben_lohn_stufe_c_bestand();

-- Angaben zur Person, die es in employees nicht gibt: Kinder mit Geburtsdatum, Geburtsname, Staatsangehörigkeit und andere.
-- id ist die des Mitarbeiters
CREATE TABLE openbuch_mitarbeiter (
  id uuid PRIMARY KEY REFERENCES employees (id) ON DELETE CASCADE,
  angaben jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_mitarbeiter_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_mitarbeiter
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mitarbeiter_no_truncate BEFORE TRUNCATE ON openbuch_mitarbeiter
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Lohndaten mit Beginn: Gehalt, Steuer- und Versicherungsmerkmale gelten ab einem Monat, bis die nächste Fassung sie ablöst.
-- Die Zeile in employees zeigt den Stand des laufenden Monats.
CREATE TABLE openbuch_mitarbeiter_versionen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  gueltig_ab date NOT NULL CHECK (extract(day FROM gueltig_ab) = 1),
  werte jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, gueltig_ab)
);
CREATE TRIGGER openbuch_mitarbeiter_versionen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_mitarbeiter_versionen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mitarbeiter_versionen_no_truncate BEFORE TRUNCATE ON openbuch_mitarbeiter_versionen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
