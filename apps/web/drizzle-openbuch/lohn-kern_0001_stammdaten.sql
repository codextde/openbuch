-- Abrechnungen mit Sozialversicherung (Stufe C) wieder zulassen: Die Sperre aus 0507 fällt weg, die Prüfung gilt wieder wie
-- in 0127. Entwürfe von vor der Sperre bleiben und lassen sich wieder rechnen, festschreiben oder löschen.
DROP TRIGGER employees_stufe_c ON employees;
DROP TRIGGER payslips_stufe_c ON payslips;
DROP TRIGGER payslip_cancellations_stufe_c ON payslip_cancellations;
DROP FUNCTION haben_lohn_stufe_c_bestand();

CREATE OR REPLACE FUNCTION haben_check_payslip() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM payslips p
     WHERE p.employee_id = NEW.employee_id AND p.year = NEW.year AND p.month = NEW.month AND p.id <> NEW.id
       AND NOT EXISTS (SELECT 1 FROM payslip_cancellations c WHERE c.payslip_id = p.id)
  ) THEN
    RAISE EXCEPTION 'Für Mitarbeiter % gibt es im Monat %/% schon eine Abrechnung', NEW.employee_id, NEW.month, NEW.year
      USING ERRCODE = 'unique_violation';
  END IF;
  IF NEW.replaces_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM payslips p JOIN payslip_cancellations c ON c.payslip_id = p.id
     WHERE p.id = NEW.replaces_id AND p.employee_id = NEW.employee_id AND p.year = NEW.year AND p.month = NEW.month
  ) THEN
    RAISE EXCEPTION 'Abrechnung % ist keine stornierte Abrechnung desselben Mitarbeiters und Monats', NEW.replaces_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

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
