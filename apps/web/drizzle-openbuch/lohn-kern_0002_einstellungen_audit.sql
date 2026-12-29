-- Einstellungen ins Audit-Log: Im Bereich lohn steht die Steuernummer, unter der die Firma die Lohnsteuer anmeldet.
-- haben_audit() nennt die Zeile nach id
ALTER TABLE openbuch_einstellungen ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE TRIGGER openbuch_einstellungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_einstellungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_einstellungen_no_truncate BEFORE TRUNCATE ON openbuch_einstellungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
