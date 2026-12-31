-- Antwort auf das Angebot, eindeutige Zahlungen eines Kontos ohne Klick zuzuordnen: OpenBuch fragt je Konto einmal.
CREATE TABLE openbuch_bank_automatik_angebote (
  bank_account_id uuid PRIMARY KEY REFERENCES bank_accounts(id) ON DELETE CASCADE,
  angenommen boolean NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_bank_automatik_angebote_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_bank_automatik_angebote
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_bank_automatik_angebote_no_truncate BEFORE TRUNCATE ON openbuch_bank_automatik_angebote
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
