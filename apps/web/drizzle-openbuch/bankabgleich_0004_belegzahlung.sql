-- Zahlung am Beleg: Angaben zur Zahlung, auch am gebuchten Beleg änderbar, denn gebucht wird daraus nichts
CREATE TABLE openbuch_beleg_zahlungsangaben (
  document_id uuid PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  -- „Wird abgebucht“: Der Lieferant zieht ein; der Beleg bleibt offen, aber niemand überweist ihn
  abbuchung boolean NOT NULL DEFAULT false,
  abbuchung_am date,
  mandat text NOT NULL DEFAULT '',
  iban text NOT NULL DEFAULT '',
  -- Skonto in Basispunkten, Frist in Tagen ab dem Belegdatum; ohne Basis gilt es auf den ganzen Betrag
  skonto_prozent integer CHECK (skonto_prozent BETWEEN 1 AND 9999),
  skonto_tage integer CHECK (skonto_tage BETWEEN 1 AND 120),
  skonto_basis bigint CHECK (skonto_basis > 0),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_beleg_zahlungsangaben_abbuchung CHECK (abbuchung OR (abbuchung_am IS NULL AND mandat = '')),
  CONSTRAINT openbuch_beleg_zahlungsangaben_skonto CHECK ((skonto_prozent IS NULL) = (skonto_tage IS NULL) AND (skonto_basis IS NULL OR skonto_prozent IS NOT NULL))
);
CREATE TRIGGER openbuch_beleg_zahlungsangaben_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_beleg_zahlungsangaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_beleg_zahlungsangaben_no_truncate BEFORE TRUNCATE ON openbuch_beleg_zahlungsangaben
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Spätere Zahlung eines Belegs auf Rechnung, die nicht über die Bank lief: bar aus der Kasse oder privat ausgelegt, auch
-- in Teilen. Betrag mit dem Vorzeichen einer Zahlung (allocations): negativ mindert, was am Beleg offen ist. Nur anhängen.
CREATE TABLE openbuch_belegzahlungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id),
  weg text NOT NULL CHECK (weg IN ('kasse', 'privat')),
  date date NOT NULL,
  amount bigint NOT NULL CHECK (amount <> 0),
  journal_entry_id uuid NOT NULL UNIQUE REFERENCES journal_entries(id),
  cash_entry_id uuid UNIQUE REFERENCES cash_entries(id),
  reverses_id uuid UNIQUE REFERENCES openbuch_belegzahlungen(id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_belegzahlungen_kasse CHECK ((weg = 'kasse') = (cash_entry_id IS NOT NULL)),
  CONSTRAINT openbuch_belegzahlungen_richtung CHECK ((amount < 0) = (reverses_id IS NULL))
);
CREATE INDEX openbuch_belegzahlungen_document ON openbuch_belegzahlungen (document_id);
CREATE TRIGGER openbuch_belegzahlungen_append_only BEFORE UPDATE OR DELETE ON openbuch_belegzahlungen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_belegzahlungen_no_truncate BEFORE TRUNCATE ON openbuch_belegzahlungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_belegzahlungen_audit AFTER INSERT ON openbuch_belegzahlungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();

DO $$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    'SELECT ' || quote_literal(array_append(haben_audited_append_only_tables(), 'openbuch_belegzahlungen')::text) || '::text[]'
  );
END;
$$;
