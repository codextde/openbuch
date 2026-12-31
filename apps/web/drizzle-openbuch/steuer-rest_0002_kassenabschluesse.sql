-- Wie eine Kasse und eine Zahlart aus dem Export der Registrierkasse im Kassenbuch heißen. Am Anbieter erkennt der
-- Bankabgleich die Auszahlung der Kartenzahlungen, am Namen der Kasse die Folge ihrer Z-Nummern.
CREATE TABLE openbuch_kassen_namen (
  art text NOT NULL CHECK (art IN ('kasse', 'zahlart')),
  schluessel text NOT NULL CHECK (length(schluessel) <= 200),
  name text NOT NULL CHECK (length(name) <= 60),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (art, schluessel)
);
CREATE TRIGGER openbuch_kassen_namen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kassen_namen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kassen_namen_no_truncate BEFORE TRUNCATE ON openbuch_kassen_namen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Aus welcher Kasse des Exports eine Tageseinnahme stammt; NULL = von Hand eingetragen. Der Name lässt sich ändern, die ID
-- der Kasse mit ihrer Z-Nummer nicht: Daran erkennt der Import einen schon gebuchten Abschluss.
ALTER TABLE openbuch_tageseinnahmen ADD COLUMN kassen_id text CHECK (length(kassen_id) <= 200);
