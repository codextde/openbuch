-- Anmeldung zum One-Stop-Shop beim BZSt (§ 18j Abs. 1 UStG): fällige Erklärungen und seit 2027 die Steuer des Ziellands (§ 3f Satz 4 UStG)
CREATE TABLE openbuch_oss_registrierungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  von date NOT NULL,
  -- Letzter Tag der Teilnahme; null = angemeldet
  bis date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_oss_registrierungen_tage CHECK (von >= '2021-07-01' AND (bis IS NULL OR bis >= von)),
  CONSTRAINT openbuch_oss_registrierungen_einmal EXCLUDE USING gist (daterange(von, bis, '[]') WITH &&)
);
CREATE TRIGGER openbuch_oss_registrierungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_oss_registrierungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_oss_registrierungen_no_truncate BEFORE TRUNCATE ON openbuch_oss_registrierungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Land und Tag der Leistung zu einer Bareinnahme ohne Rechnung mit der Steuer des Ziellands; nur anhängen
CREATE TABLE openbuch_oss_bareinnahmen (
  cash_entry_id uuid PRIMARY KEY REFERENCES cash_entries (id),
  land text NOT NULL CHECK (land ~ '^[A-Z]{2}$'),
  leistungstag date NOT NULL CHECK (leistungstag >= '2021-07-01'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_oss_bareinnahmen_append_only BEFORE UPDATE OR DELETE ON openbuch_oss_bareinnahmen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_oss_bareinnahmen_audit AFTER INSERT ON openbuch_oss_bareinnahmen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_oss_bareinnahmen_no_truncate BEFORE TRUNCATE ON openbuch_oss_bareinnahmen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
