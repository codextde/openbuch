-- Freistellungsbescheinigung zum Steuerabzug bei Bauleistungen (§ 48b EStG): Ohne sie behält ein Kunde, der Unternehmer ist, 15 %
-- der Rechnung ein (§ 48 Abs. 1 EStG). Angaben nach § 48b Abs. 3; die Datei liegt im Dokumentenspeicher.
CREATE TABLE openbuch_exemption_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL CHECK (number = btrim(number) AND char_length(number) BETWEEN 1 AND 60),
  tax_office text NOT NULL CHECK (tax_office = btrim(tax_office) AND char_length(tax_office) BETWEEN 1 AND 120),
  valid_from date NOT NULL,
  valid_to date NOT NULL,
  -- Auf neuen Rechnungen vorausgewählt
  preselect boolean NOT NULL DEFAULT true,
  filename text NOT NULL,
  sha256 text NOT NULL,
  size integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_exemption_certificates_period CHECK (valid_to >= valid_from)
);
CREATE TRIGGER openbuch_exemption_certificates_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_exemption_certificates
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_exemption_certificates_no_truncate BEFORE TRUNCATE ON openbuch_exemption_certificates
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Die Rechnung nennt die am Rechnungstag gültige Bescheinigung und bekommt sie als Anhang
ALTER TABLE openbuch_invoice_extras ADD COLUMN exemption_note boolean NOT NULL DEFAULT false;
