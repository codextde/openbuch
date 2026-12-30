-- Umbuchung von Aufwand, der bar über 10.000 € gezahlt ist (§ 4 Abs. 5 Satz 1 Nr. 14 EStG): je Barzahlung ihre
-- Buchung im Journal, der Beleg und die Zahlung; ohne Zahlung ist es die, die mit dem Beleg gebucht wurde.
-- Aufgehoben ist sie, sobald es eine Gegenbuchung gibt. Nur anhängen.
CREATE TABLE openbuch_barzahlung_umbuchungen (
  journal_entry_id uuid PRIMARY KEY REFERENCES journal_entries(id),
  document_id uuid NOT NULL REFERENCES documents(id),
  belegzahlung_id uuid REFERENCES openbuch_belegzahlungen(id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_barzahlung_umbuchungen_document ON openbuch_barzahlung_umbuchungen (document_id);
CREATE TRIGGER openbuch_barzahlung_umbuchungen_append_only BEFORE UPDATE OR DELETE ON openbuch_barzahlung_umbuchungen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_barzahlung_umbuchungen_no_truncate BEFORE TRUNCATE ON openbuch_barzahlung_umbuchungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_barzahlung_umbuchungen_audit AFTER INSERT ON openbuch_barzahlung_umbuchungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();

DO $$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    'SELECT ' || quote_literal(array_append(haben_audited_append_only_tables(), 'openbuch_barzahlung_umbuchungen')::text) || '::text[]'
  );
END;
$$;
