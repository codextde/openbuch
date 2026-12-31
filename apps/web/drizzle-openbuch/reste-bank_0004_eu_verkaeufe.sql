-- Verkauf ohne Rechnung mit deutscher Umsatzsteuer: Ging er an einen Privatkunden in einem anderen EU-Land? Danach zählt er zur
-- Schwelle von 10.000 € (§ 3a Abs. 5 Satz 3, § 3c Abs. 4 UStG). Eine Angabe zur Buchung, die an ihr nichts ändert; sie lässt sich
-- später nachtragen und berichtigen.
CREATE TABLE openbuch_eu_verkaeufe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allocation_id uuid UNIQUE REFERENCES allocations (id),
  cash_entry_id uuid UNIQUE REFERENCES cash_entries (id),
  -- null: zählt nicht, also Deutschland, ein Unternehmen oder ein Land außerhalb der EU
  land text CHECK (land ~ '^[A-Z]{2}$'),
  leistungstag date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_eu_verkaeufe_quelle CHECK (num_nonnulls(allocation_id, cash_entry_id) = 1)
);
CREATE TRIGGER openbuch_eu_verkaeufe_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_eu_verkaeufe
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_eu_verkaeufe_no_truncate BEFORE TRUNCATE ON openbuch_eu_verkaeufe
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
