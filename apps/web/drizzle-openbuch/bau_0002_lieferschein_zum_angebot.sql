-- Lieferschein direkt aus dem angenommenen Angebot, ohne Auftragsbestätigung. id ist die des Lieferscheins; Entwurf und
-- festgeschriebener haben dieselbe. Der Bezug verhindert, dass die Lieferung neben dem Angebot noch einmal berechnet wird.
CREATE TABLE openbuch_delivery_note_quotes (
  id uuid PRIMARY KEY,
  quote_id uuid NOT NULL REFERENCES quotes(id)
);
CREATE INDEX openbuch_delivery_note_quotes_quote ON openbuch_delivery_note_quotes (quote_id);

CREATE FUNCTION haben_openbuch_delivery_note_quote_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR EXISTS (SELECT 1 FROM delivery_notes WHERE id = OLD.id) THEN
    RAISE EXCEPTION 'Der Bezug von Lieferschein % zu seinem Angebot ist fest', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER openbuch_delivery_note_quotes_locked BEFORE UPDATE OR DELETE ON openbuch_delivery_note_quotes
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_delivery_note_quote_guard();
CREATE TRIGGER openbuch_delivery_note_quotes_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_delivery_note_quotes
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_delivery_note_quotes_no_truncate BEFORE TRUNCATE ON openbuch_delivery_note_quotes
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
