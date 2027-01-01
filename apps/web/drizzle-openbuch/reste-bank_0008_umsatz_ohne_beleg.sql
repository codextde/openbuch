-- Eine Abbuchung gehört zur Überweisung eines Belegs, der noch nicht gebucht ist, und wartet auf ihn. Wer sie trotzdem anders
-- zuordnen will, entscheidet das je Umsatz und Beleg ausdrücklich; hier steht, wer es wann war. Nur anhängen.
CREATE TABLE openbuch_umsatz_ohne_beleg (
  transaction_id uuid NOT NULL REFERENCES bank_transactions(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (transaction_id, document_id)
);
CREATE INDEX openbuch_umsatz_ohne_beleg_beleg ON openbuch_umsatz_ohne_beleg (document_id);
CREATE TRIGGER openbuch_umsatz_ohne_beleg_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_umsatz_ohne_beleg
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_umsatz_ohne_beleg_no_truncate BEFORE TRUNCATE ON openbuch_umsatz_ohne_beleg
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
