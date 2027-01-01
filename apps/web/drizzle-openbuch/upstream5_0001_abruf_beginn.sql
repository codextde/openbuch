-- Seit #4348 beginnt ein Abruf über FinTS in bank_imports mit dem ersten gelieferten Umsatz. Für den Mahnlauf zählt dagegen der
-- Tag, ab dem OpenBuch gefragt hat: Was die Bank davor nicht nennt, gab es nicht. Nur, wenn er vor dem Beginn des Imports liegt;
-- Importe von vor diesem Schritt nennen ihn noch selbst.
CREATE TABLE openbuch_abruf_beginn (
  import_id uuid PRIMARY KEY REFERENCES bank_imports(id),
  ab date NOT NULL
);
CREATE TRIGGER openbuch_abruf_beginn_append_only BEFORE UPDATE OR DELETE ON openbuch_abruf_beginn
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_abruf_beginn_no_truncate BEFORE TRUNCATE ON openbuch_abruf_beginn
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_abruf_beginn_audit AFTER INSERT ON openbuch_abruf_beginn
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
DO $$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    'SELECT ' || quote_literal(array_append(haben_audited_append_only_tables(), 'openbuch_abruf_beginn')::text) || '::text[]'
  );
END;
$$;
