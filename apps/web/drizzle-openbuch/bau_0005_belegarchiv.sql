-- Erledigte Belege aus den Listen nehmen, ohne sie zu löschen. Eigene Tabelle: Rechnungen, Angebote, Auftragsbestätigungen und
-- Lieferscheine sind nach dem Festschreiben versiegelt. An Beträgen und offenen Posten ändert das Archiv nichts.
CREATE TABLE openbuch_document_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid UNIQUE REFERENCES invoices (id),
  quote_id uuid UNIQUE REFERENCES quotes (id),
  order_confirmation_id uuid UNIQUE REFERENCES order_confirmations (id),
  delivery_note_id uuid UNIQUE REFERENCES delivery_notes (id),
  reason text CHECK (reason = btrim(reason) AND char_length(reason) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_document_archive_one CHECK (num_nonnulls(invoice_id, quote_id, order_confirmation_id, delivery_note_id) = 1)
);
CREATE TRIGGER openbuch_document_archive_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_document_archive
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_document_archive_no_truncate BEFORE TRUNCATE ON openbuch_document_archive
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
