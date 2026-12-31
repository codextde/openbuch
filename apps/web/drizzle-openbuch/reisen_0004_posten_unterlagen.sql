-- Vertrag, Übergabeprotokoll und was sonst zu einem sonstigen Posten gehört, wie loan_files
CREATE TABLE openbuch_posten_dateien (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  posten_id uuid NOT NULL REFERENCES openbuch_posten (id),
  label text NOT NULL CHECK (length(btrim(label)) > 0),
  date date NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  sha256 text NOT NULL,
  size integer NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  audit_zufall uuid NOT NULL DEFAULT gen_random_uuid()
);
CREATE UNIQUE INDEX openbuch_posten_dateien_sha256 ON openbuch_posten_dateien (posten_id, sha256);
CREATE INDEX openbuch_posten_dateien_datei ON openbuch_posten_dateien (sha256);
CREATE TRIGGER openbuch_posten_dateien_audit_zufall BEFORE INSERT OR UPDATE ON openbuch_posten_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_audit_zufall();
CREATE TRIGGER openbuch_posten_dateien_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_posten_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_posten_dateien_no_truncate BEFORE TRUNCATE ON openbuch_posten_dateien
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Ein Darlehen, das die Bank gleich an den Lieferanten auszahlt: Die Zahlung am Beleg ist zugleich die Auszahlung
CREATE TABLE openbuch_darlehen_auszahlungen (
  belegzahlung_id uuid PRIMARY KEY REFERENCES openbuch_belegzahlungen (id),
  loan_id uuid NOT NULL REFERENCES loans (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_darlehen_auszahlungen_loan ON openbuch_darlehen_auszahlungen (loan_id);
CREATE TRIGGER openbuch_darlehen_auszahlungen_append_only BEFORE UPDATE OR DELETE ON openbuch_darlehen_auszahlungen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_darlehen_auszahlungen_audit AFTER INSERT ON openbuch_darlehen_auszahlungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_darlehen_auszahlungen_no_truncate BEFORE TRUNCATE ON openbuch_darlehen_auszahlungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
