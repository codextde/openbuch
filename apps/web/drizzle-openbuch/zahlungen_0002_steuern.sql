-- Steuern per Überweisung, Vermerke zu Änderungen nach der Meldung, ersetzte Voranmeldungen

-- Zahlungsweg je Steuer; ohne Zeile zieht das Finanzamt per Lastschrift ein. Beträge je Termin laut Vorauszahlungsbescheid
CREATE TABLE openbuch_steuerwege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  steuer text NOT NULL UNIQUE CHECK (steuer IN ('ust', 'est', 'kst', 'gewst')),
  ueberweisung boolean NOT NULL,
  ab date NOT NULL,
  empfaenger text NOT NULL DEFAULT '',
  iban text NOT NULL DEFAULT '',
  kennung text NOT NULL DEFAULT '' CHECK (char_length(kennung) <= 40),
  betrag bigint NOT NULL DEFAULT 0 CHECK (betrag BETWEEN 0 AND 99999999999),
  soli bigint NOT NULL DEFAULT 0 CHECK (soli BETWEEN 0 AND 99999999999),
  kist bigint NOT NULL DEFAULT 0 CHECK (kist BETWEEN 0 AND 99999999999),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_steuerwege_ziel CHECK (NOT ueberweisung OR (btrim(empfaenger) <> '' AND iban <> '' AND btrim(kennung) <> ''))
);
CREATE TRIGGER openbuch_steuerwege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_steuerwege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_steuerwege_no_truncate BEFORE TRUNCATE ON openbuch_steuerwege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- „Erledigt mit Begründung“ zu einer Buchung, die nach der Voranmeldung kam; der letzte Vermerk gilt
CREATE TABLE openbuch_ust_aenderung_vermerke (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vat_return_id uuid NOT NULL REFERENCES vat_returns(id),
  journal_entry_id uuid NOT NULL REFERENCES journal_entries(id),
  erledigt boolean NOT NULL,
  begruendung text NOT NULL DEFAULT '' CHECK (char_length(begruendung) <= 500),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT openbuch_ust_aenderung_vermerke_grund CHECK (NOT erledigt OR btrim(begruendung) <> '')
);
CREATE INDEX openbuch_ust_aenderung_vermerke_buchung ON openbuch_ust_aenderung_vermerke (vat_return_id, journal_entry_id, created_at DESC);
CREATE TRIGGER openbuch_ust_aenderung_vermerke_append_only BEFORE UPDATE OR DELETE ON openbuch_ust_aenderung_vermerke
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_ust_aenderung_vermerke_audit AFTER INSERT ON openbuch_ust_aenderung_vermerke
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_ust_aenderung_vermerke_no_truncate BEFORE TRUNCATE ON openbuch_ust_aenderung_vermerke
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Für den falschen Zeitraum gesendete Voranmeldungen: Sie bleiben unverändert gespeichert, zählen aber nicht mehr, sobald die
-- richtige sie ersetzt. Der letzte Eintrag gilt
CREATE TABLE openbuch_ust_ersetzt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vat_return_id uuid NOT NULL REFERENCES vat_returns(id),
  ersetzt boolean NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX openbuch_ust_ersetzt_anmeldung ON openbuch_ust_ersetzt (vat_return_id, created_at DESC);
CREATE TRIGGER openbuch_ust_ersetzt_append_only BEFORE UPDATE OR DELETE ON openbuch_ust_ersetzt
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_ust_ersetzt_audit AFTER INSERT ON openbuch_ust_ersetzt
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_ust_ersetzt_no_truncate BEFORE TRUNCATE ON openbuch_ust_ersetzt
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

CREATE FUNCTION haben_openbuch_ust_ersetzt(anmeldung uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT e.ersetzt FROM openbuch_ust_ersetzt e WHERE e.vat_return_id = anmeldung ORDER BY e.created_at DESC LIMIT 1), false)
$$;

DO $do$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    format('SELECT %L::text[]', haben_audited_append_only_tables() || ARRAY['openbuch_ust_aenderung_vermerke', 'openbuch_ust_ersetzt'])
  );
END
$do$;
