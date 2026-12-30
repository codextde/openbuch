-- Nach der Prüfung des Sendens: Hinweise am Auftrag, von Hand Erledigtes, geänderte IBANs, zwei Inhaber für die Grenze, Sicherheitsmeldungen

-- Was beim Anlegen an der Überweisung auffiel, etwa „IBAN erst seit gestern im Kontakt“: Wer freigibt, sieht es noch
ALTER TABLE openbuch_ueberweisung_posten ADD COLUMN hinweise jsonb NOT NULL DEFAULT '[]';

-- „Ausgeführt“, wenn der Kontoauszug die Referenz nicht nennt
ALTER TABLE openbuch_ueberweisung_vermerke ADD COLUMN ausgefuehrt boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT openbuch_ueberweisung_vermerke_eins CHECK (NOT (ausgefuehrt AND nicht_ausgefuehrt));

-- Seit wann die IBAN gilt, wenn sie eine andere abgelöst hat
ALTER TABLE openbuch_steuerwege ADD COLUMN iban_seit timestamptz;
ALTER TABLE openbuch_ueberweisungsvorlagen ADD COLUMN iban_seit timestamptz;

-- Grenze für die zweite Person anheben oder aufheben: beantragt von einem Inhaber, gilt erst mit dem Ja eines zweiten
ALTER TABLE openbuch_zahlungsverkehr
  ADD COLUMN antrag_von text,
  ADD COLUMN antrag_am timestamptz,
  ADD COLUMN antrag_zweite_person_ab bigint CHECK (antrag_zweite_person_ab BETWEEN 1 AND 99999999999),
  ADD CONSTRAINT openbuch_zahlungsverkehr_antrag CHECK ((antrag_von IS NULL) = (antrag_am IS NULL) AND (antrag_von IS NOT NULL OR antrag_zweite_person_ab IS NULL));

-- „Als überwiesen vermerkt“: vom privaten Konto, mit dem GiroCode oder vom Finanzamt verrechnet. Der letzte Eintrag je Schlüssel gilt
CREATE TABLE openbuch_zahlung_erledigt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Wie in der Liste: „steuer:ust:<Voranmeldung>“, „lohn:<Abrechnung>“, „frei:<Überweisung>“
  schluessel text NOT NULL,
  erledigt boolean NOT NULL,
  titel text NOT NULL,
  untertitel text NOT NULL,
  betrag bigint NOT NULL CHECK (betrag > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX openbuch_zahlung_erledigt_schluessel ON openbuch_zahlung_erledigt (schluessel, created_at DESC);
CREATE TRIGGER openbuch_zahlung_erledigt_append_only BEFORE UPDATE OR DELETE ON openbuch_zahlung_erledigt
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_zahlung_erledigt_audit AFTER INSERT ON openbuch_zahlung_erledigt
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zahlung_erledigt_no_truncate BEFORE TRUNCATE ON openbuch_zahlung_erledigt
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Was alle Inhaber erfahren: geänderter Bankzugang, Senden eingeschaltet, Grenze für die zweite Person geändert
CREATE TABLE openbuch_sicherheitsmeldungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titel text NOT NULL,
  text text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_sicherheitsmeldungen_zeit ON openbuch_sicherheitsmeldungen (created_at DESC);
CREATE TRIGGER openbuch_sicherheitsmeldungen_append_only BEFORE UPDATE OR DELETE ON openbuch_sicherheitsmeldungen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_sicherheitsmeldungen_audit AFTER INSERT ON openbuch_sicherheitsmeldungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_sicherheitsmeldungen_no_truncate BEFORE TRUNCATE ON openbuch_sicherheitsmeldungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Wer eine Meldung gelesen hat; bei allen anderen Inhabern bleibt sie stehen
CREATE TABLE openbuch_sicherheitsmeldungen_gelesen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meldung_id uuid NOT NULL REFERENCES openbuch_sicherheitsmeldungen(id),
  user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (meldung_id, user_id)
);
CREATE TRIGGER openbuch_sicherheitsmeldungen_gelesen_append_only BEFORE UPDATE OR DELETE ON openbuch_sicherheitsmeldungen_gelesen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_sicherheitsmeldungen_gelesen_audit AFTER INSERT ON openbuch_sicherheitsmeldungen_gelesen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_sicherheitsmeldungen_gelesen_no_truncate BEFORE TRUNCATE ON openbuch_sicherheitsmeldungen_gelesen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

DO $do$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    format(
      'SELECT %L::text[]',
      haben_audited_append_only_tables() || ARRAY['openbuch_zahlung_erledigt', 'openbuch_sicherheitsmeldungen', 'openbuch_sicherheitsmeldungen_gelesen']
    )
  );
END
$do$;
