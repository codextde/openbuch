-- Umsatz ausblenden: aus der Liste der offenen, mit Grund. Nur anhängen: Einblenden ist eine neue Zeile, es gilt die letzte.
-- Gebucht wird dadurch nichts; die Vorprüfung nennt ausgeblendete Umsätze der Geschäftskonten (§ 146 Abs. 1 AO).
CREATE TABLE openbuch_umsatz_ausgeblendet (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lfd bigint GENERATED ALWAYS AS IDENTITY,
  transaction_id uuid NOT NULL REFERENCES bank_transactions(id),
  ausgeblendet boolean NOT NULL,
  grund text NOT NULL DEFAULT '',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_umsatz_ausgeblendet_grund CHECK (NOT ausgeblendet OR btrim(grund) <> '')
);
CREATE INDEX openbuch_umsatz_ausgeblendet_letzte ON openbuch_umsatz_ausgeblendet (transaction_id, lfd DESC);
CREATE TRIGGER openbuch_umsatz_ausgeblendet_append_only BEFORE UPDATE OR DELETE ON openbuch_umsatz_ausgeblendet
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_umsatz_ausgeblendet_no_truncate BEFORE TRUNCATE ON openbuch_umsatz_ausgeblendet
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_umsatz_ausgeblendet_audit AFTER INSERT ON openbuch_umsatz_ausgeblendet
  FOR EACH ROW EXECUTE FUNCTION haben_audit();

-- „Buchhaltung ab“ je Konto: ganz offene Umsätze davor zählen nicht als offen
ALTER TABLE bank_accounts ADD COLUMN openbuch_buchhaltung_ab date;

DO $$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    'SELECT ' || quote_literal(array_append(haben_audited_append_only_tables(), 'openbuch_umsatz_ausgeblendet')::text) || '::text[]'
  );
END;
$$;
