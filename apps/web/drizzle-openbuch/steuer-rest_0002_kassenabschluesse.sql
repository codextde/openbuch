-- Wer hinter einer Zahlart der Registrierkasse steht: Danach erkennt der Bankabgleich die Auszahlung der Kartenzahlungen
CREATE TABLE openbuch_kassen_zahlarten (
  zahlart text PRIMARY KEY CHECK (length(zahlart) BETWEEN 1 AND 80),
  anbieter text NOT NULL CHECK (length(anbieter) BETWEEN 1 AND 60),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_kassen_zahlarten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kassen_zahlarten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kassen_zahlarten_no_truncate BEFORE TRUNCATE ON openbuch_kassen_zahlarten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
