-- Korrektur einer festgeschriebenen Lohnabrechnung (docs/lohn-korrektur.md): Die alte ist storniert, die neue verweist auf sie.
-- Hier stehen Grund, Unterschied und wie er ausgeglichen wird. Ohne neue Abrechnung ist es die Entscheidung, den Monat zu lassen.
CREATE TABLE openbuch_lohn_korrekturen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id),
  jahr smallint NOT NULL,
  monat smallint NOT NULL CHECK (monat BETWEEN 1 AND 12),
  alt_payslip_id uuid NOT NULL REFERENCES payslips (id),
  neu_payslip_id uuid UNIQUE REFERENCES payslips (id),
  grund text NOT NULL CHECK (grund <> ''),
  -- naechster_lohn: eigene Zeile in der nächsten Abrechnung ab verrechnen_ab; getrennt: eigene Überweisung oder Rückzahlung;
  -- offen: der alte Betrag war noch nicht gezahlt, es gilt der neue
  verrechnung text CHECK (verrechnung IN ('naechster_lohn', 'getrennt', 'offen')),
  verrechnen_ab date,
  differenz jsonb NOT NULL,
  datum date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((neu_payslip_id IS NULL) = (verrechnung IS NULL)),
  CHECK ((verrechnung IS NOT DISTINCT FROM 'naechster_lohn') = (verrechnen_ab IS NOT NULL))
);
CREATE INDEX openbuch_lohn_korrekturen_employee ON openbuch_lohn_korrekturen (employee_id, jahr, monat);
CREATE INDEX openbuch_lohn_korrekturen_alt ON openbuch_lohn_korrekturen (alt_payslip_id);

-- Eine Korrektur bleibt stehen; ändern lässt sich nur noch, wie der Unterschied ausgeglichen wird
CREATE FUNCTION haben_openbuch_lohn_korrektur_schutz() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'verrechnung' - 'verrechnen_ab') IS DISTINCT FROM (to_jsonb(OLD) - 'verrechnung' - 'verrechnen_ab') THEN
    RAISE EXCEPTION 'Eine Lohnkorrektur lässt sich nicht ändern oder löschen' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_lohn_korrekturen_schutz BEFORE UPDATE OR DELETE ON openbuch_lohn_korrekturen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_lohn_korrektur_schutz();
CREATE TRIGGER openbuch_lohn_korrekturen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lohn_korrekturen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohn_korrekturen_no_truncate BEFORE TRUNCATE ON openbuch_lohn_korrekturen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
