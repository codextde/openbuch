-- Grundlage: 0507_lohn_stufe_c_bestand.sql
-- Ohne die Ausnahme für archivierte Entwürfe der Stufe C: OpenBuch rechnet sie wieder, wie in 0127 zählt jede Abrechnung.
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
