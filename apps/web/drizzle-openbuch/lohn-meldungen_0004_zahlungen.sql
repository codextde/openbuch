-- Beiträge und Lohnsteuer in einer SEPA-Datei: was an die Bank ging, nur anhängen (wie sepa_payslip_items)
CREATE TABLE openbuch_sepa_abgaben (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES sepa_transfers (id),
  gegenstand text NOT NULL,
  end_to_end_id text NOT NULL UNIQUE,
  amount bigint NOT NULL CHECK (amount > 0),
  creditor_name text NOT NULL,
  creditor_iban text NOT NULL,
  remittance text NOT NULL
);
CREATE INDEX openbuch_sepa_abgaben_gegenstand ON openbuch_sepa_abgaben (gegenstand);
CREATE INDEX openbuch_sepa_abgaben_transfer ON openbuch_sepa_abgaben (transfer_id);

-- Bar ausgezahlter Lohn: welche Zeile im Kassenbuch zu welcher Abrechnung gehört; storniert wird im Kassenbuch
CREATE TABLE openbuch_lohn_barzahlungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payslip_id uuid NOT NULL REFERENCES payslips (id),
  cash_entry_id uuid NOT NULL UNIQUE REFERENCES cash_entries (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_lohn_barzahlungen_payslip ON openbuch_lohn_barzahlungen (payslip_id);

CREATE TRIGGER openbuch_sepa_abgaben_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_sepa_abgaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_sepa_abgaben_append_only BEFORE UPDATE OR DELETE ON openbuch_sepa_abgaben
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_sepa_abgaben_no_truncate BEFORE TRUNCATE ON openbuch_sepa_abgaben
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_lohn_barzahlungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lohn_barzahlungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohn_barzahlungen_append_only BEFORE UPDATE OR DELETE ON openbuch_lohn_barzahlungen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_lohn_barzahlungen_no_truncate BEFORE TRUNCATE ON openbuch_lohn_barzahlungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
