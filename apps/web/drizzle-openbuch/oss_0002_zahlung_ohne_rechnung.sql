-- Land und Tag der Leistung zu einer direkt gebuchten Zahlung mit der Steuer des Ziellands, etwa vom Marktplatz; nur anhängen
CREATE TABLE openbuch_oss_einnahmen (
  allocation_id uuid PRIMARY KEY REFERENCES allocations (id),
  land text NOT NULL CHECK (land ~ '^[A-Z]{2}$'),
  leistungstag date NOT NULL CHECK (leistungstag >= '2021-07-01'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_oss_einnahmen_append_only BEFORE UPDATE OR DELETE ON openbuch_oss_einnahmen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_oss_einnahmen_audit AFTER INSERT ON openbuch_oss_einnahmen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_oss_einnahmen_no_truncate BEFORE TRUNCATE ON openbuch_oss_einnahmen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
