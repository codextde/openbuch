-- Zwei weitere Angaben zur Rechnung: die Zeile des Zahlungsplans bei einem Abschlag zur Auftragsbestätigung (am Angebot steht sie in
-- invoices.payment_plan_row) und der Sicherheitseinbehalt. retention_amount ist der Betrag in Cent, bei retention_percent
-- (Basispunkte) daraus gerechnet.
ALTER TABLE openbuch_invoice_extras
  ADD COLUMN plan_row smallint CHECK (plan_row >= 0),
  ADD COLUMN retention_percent integer CHECK (retention_percent BETWEEN 1 AND 10000),
  ADD COLUMN retention_amount bigint CHECK (retention_amount >= 0),
  ADD COLUMN retention_due date,
  ADD CONSTRAINT openbuch_invoice_extras_retention CHECK (
    (retention_amount IS NULL) = (retention_due IS NULL) AND (retention_percent IS NULL OR retention_amount IS NOT NULL)
  );

-- Vorzeitig fällig gestellt, etwa gegen Bürgschaft. Eine Zeile je Rechnung; sie entsteht erst nach dem Festschreiben, deshalb
-- steht sie nicht bei den versiegelten Angaben.
CREATE TABLE openbuch_retention_releases (
  id uuid PRIMARY KEY REFERENCES invoices(id) ON DELETE CASCADE,
  released_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_retention_releases_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_retention_releases
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_retention_releases_no_truncate BEFORE TRUNCATE ON openbuch_retention_releases
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
