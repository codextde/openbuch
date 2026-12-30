-- Eigener Nummernkreis für Stornos und Rechnungskorrekturen. Ohne Format zählen sie wie bisher im Kreis der Rechnungen. Den Zähler
-- führt invoice_number_counters unter dem Kalenderjahr mit Minus, so gelten dort dieselben Sperren und derselbe Unique-Index.
CREATE TABLE openbuch_korrekturnummern (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  format text CHECK (format <> ''),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_korrekturnummern_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_korrekturnummern
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_korrekturnummern_no_truncate BEFORE TRUNCATE ON openbuch_korrekturnummern
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
