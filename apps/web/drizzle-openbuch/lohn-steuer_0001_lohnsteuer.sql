-- ELStAM: was der Arbeitgeber in Mein ELSTER getan und dort gesehen hat. Ohne Person ist es die monatliche Abfrage der Änderungen
-- (§ 39e Abs. 5 Satz 3 EStG), gueltig_ab dann der Erste des Monats. angaben: Merkmale eines Abrufs, Referenzdatum einer Anmeldung
CREATE TABLE openbuch_elstam (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid REFERENCES employees (id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('anmeldung', 'abruf', 'abmeldung', 'monatsabfrage')),
  datum date NOT NULL,
  gueltig_ab date NOT NULL,
  angaben jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((employee_id IS NULL) = (art = 'monatsabfrage'))
);
CREATE INDEX openbuch_elstam_employee ON openbuch_elstam (employee_id, datum);
CREATE UNIQUE INDEX openbuch_elstam_monat ON openbuch_elstam (gueltig_ab) WHERE employee_id IS NULL;

-- Lohnsteuer-Jahresausgleich (§ 42b EStG): durchführen oder bewusst nicht, mit Grund
CREATE TABLE openbuch_jahresausgleich (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  jahr smallint NOT NULL,
  durchfuehren boolean NOT NULL,
  grund text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, jahr)
);

CREATE TRIGGER openbuch_elstam_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_elstam
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_elstam_no_truncate BEFORE TRUNCATE ON openbuch_elstam
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_jahresausgleich_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_jahresausgleich
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_jahresausgleich_no_truncate BEFORE TRUNCATE ON openbuch_jahresausgleich
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
