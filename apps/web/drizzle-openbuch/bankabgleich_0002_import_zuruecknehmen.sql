-- Import einer Auszugsdatei zurücknehmen: Umsätze lassen sich nicht löschen, also bekommt jeder am selben Tag eine
-- Gegenzeile und ist mit ihr verrechnet. Diese Zeile sagt, dass Import und Gegenzeilen nichts mehr belegen.
CREATE TABLE openbuch_import_zurueckgenommen (
  import_id uuid PRIMARY KEY REFERENCES bank_imports(id),
  gegen_import_id uuid NOT NULL UNIQUE REFERENCES bank_imports(id),
  grund text NOT NULL CHECK (btrim(grund) <> ''),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (import_id <> gegen_import_id)
);
CREATE TRIGGER openbuch_import_zurueckgenommen_append_only BEFORE UPDATE OR DELETE ON openbuch_import_zurueckgenommen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_import_zurueckgenommen_no_truncate BEFORE TRUNCATE ON openbuch_import_zurueckgenommen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_import_zurueckgenommen_audit AFTER INSERT ON openbuch_import_zurueckgenommen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();

-- Die Verrechnung einer Rücknahme bleibt: aufgehoben stünden Umsatz und Gegenzeile wieder offen da
CREATE FUNCTION haben_openbuch_ruecknahme_bleibt() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.reverses_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM bank_transactions t
      JOIN openbuch_import_zurueckgenommen z ON t.import_id IN (z.import_id, z.gegen_import_id)
     WHERE t.id IN (NEW.transaction_id, NEW.counter_transaction_id)
  ) THEN
    RAISE EXCEPTION 'Ein zurückgenommener Import lässt sich nicht wiederherstellen; importiere die Datei neu.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ruecknahme_bleibt BEFORE INSERT ON bank_neutralizations
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ruecknahme_bleibt();

-- Nur anhängbare Tabellen ohne Siegel gleicht die Integritätsprüfung mit dem Audit-Log ab; die Liste wächst um diese
DO $$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    'SELECT ' || quote_literal(array_append(haben_audited_append_only_tables(), 'openbuch_import_zurueckgenommen')::text) || '::text[]'
  );
END;
$$;

-- Umsätze, die ein Import schon vorgefunden und deshalb nicht noch einmal angelegt hat. Haben hält das nur für Abrufe über
-- Kennungen fest (bank_import_transactions) und wertet es für Dubletten aus; hier steht es für Dateien und FinTS, damit die
-- Rücknahme eines Imports keinem späteren seine Umsätze nimmt.
CREATE TABLE openbuch_import_funde (
  import_id uuid NOT NULL REFERENCES bank_imports(id),
  transaction_id uuid NOT NULL REFERENCES bank_transactions(id),
  PRIMARY KEY (import_id, transaction_id)
);
CREATE INDEX openbuch_import_funde_transaction ON openbuch_import_funde (transaction_id);
CREATE TRIGGER openbuch_import_funde_append_only BEFORE UPDATE OR DELETE ON openbuch_import_funde
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_import_funde_no_truncate BEFORE TRUNCATE ON openbuch_import_funde
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_import_funde_audit AFTER INSERT ON openbuch_import_funde
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
DO $$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    'SELECT ' || quote_literal(array_append(haben_audited_append_only_tables(), 'openbuch_import_funde')::text) || '::text[]'
  );
END;
$$;
