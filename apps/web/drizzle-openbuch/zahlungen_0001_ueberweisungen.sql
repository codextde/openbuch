-- Überweisungen jeder Art: vorbereitete, Vorlagen, die einzelnen Überweisungen erzeugter Dateien, Sperrliste

-- Vorbereitet: frei, zwischen eigenen Konten oder mit eigenem Betrag zu einem Beleg (dann ohne Empfänger, er gilt beim Erzeugen)
CREATE TABLE openbuch_ueberweisungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  art text NOT NULL CHECK (art IN ('frei', 'eigen', 'beleg')),
  status text NOT NULL DEFAULT 'vorbereitet' CHECK (status IN ('vorbereitet', 'erzeugt')),
  empfaenger text NOT NULL DEFAULT '',
  iban text NOT NULL DEFAULT '',
  bic text NOT NULL DEFAULT '',
  betrag bigint NOT NULL CHECK (betrag BETWEEN 1 AND 99999999999),
  zweck text NOT NULL DEFAULT '' CHECK (char_length(zweck) <= 140),
  faellig date,
  notiz text NOT NULL DEFAULT '' CHECK (char_length(notiz) <= 500),
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  document_id uuid REFERENCES documents(id),
  von_konto_id uuid REFERENCES bank_accounts(id),
  nach_konto_id uuid REFERENCES bank_accounts(id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ueberweisungen_ziel CHECK (
    (art = 'beleg' AND document_id IS NOT NULL)
    OR (art = 'frei' AND document_id IS NULL AND btrim(empfaenger) <> '' AND iban <> '')
    OR (art = 'eigen' AND document_id IS NULL AND von_konto_id IS NOT NULL AND nach_konto_id IS NOT NULL AND von_konto_id <> nach_konto_id)
  )
);
CREATE UNIQUE INDEX openbuch_ueberweisungen_beleg ON openbuch_ueberweisungen (document_id) WHERE art = 'beleg' AND status = 'vorbereitet';
CREATE INDEX openbuch_ueberweisungen_status ON openbuch_ueberweisungen (status, faellig);

-- Was in einer Datei steht, bleibt zu ihr nachlesbar: eine erzeugte Überweisung ändert und löscht niemand mehr
CREATE FUNCTION haben_openbuch_erzeugte_ueberweisung() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'erzeugt' THEN
    -- Wird der Kontakt gelöscht, fällt nur der Verweis auf ihn weg
    IF TG_OP = 'UPDATE' AND NEW.contact_id IS NULL AND to_jsonb(NEW) - 'contact_id' = to_jsonb(OLD) - 'contact_id' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Überweisung % ist erzeugt und unveränderlich', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ueberweisungen_erzeugt BEFORE UPDATE OR DELETE ON openbuch_ueberweisungen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_erzeugte_ueberweisung();
CREATE TRIGGER openbuch_ueberweisungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_ueberweisungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_ueberweisungen_no_truncate BEFORE TRUNCATE ON openbuch_ueberweisungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Jede einzelne Überweisung einer Datei. Belege und Löhne stehen zusätzlich in sepa_transfer_items und sepa_payslip_items
CREATE TABLE openbuch_ueberweisung_posten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES sepa_transfers(id),
  end_to_end_id text NOT NULL UNIQUE,
  art text NOT NULL CHECK (art IN ('frei', 'eigen', 'beleg', 'lohn', 'steuer')),
  ausfuehrung date NOT NULL,
  betrag bigint NOT NULL CHECK (betrag > 0),
  empfaenger text NOT NULL,
  iban text NOT NULL,
  bic text NOT NULL DEFAULT '',
  zweck text NOT NULL DEFAULT '',
  notiz text NOT NULL DEFAULT '',
  ueberweisung_id uuid REFERENCES openbuch_ueberweisungen(id),
  document_id uuid REFERENCES documents(id),
  payslip_id uuid REFERENCES payslips(id),
  nach_konto_id uuid REFERENCES bank_accounts(id),
  -- Steuer und Termin, etwa „ust:<Voranmeldung>“ oder „est:2027-03-10“
  steuer text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ueberweisung_posten_steuer CHECK ((art = 'steuer') = (steuer IS NOT NULL))
);
CREATE INDEX openbuch_ueberweisung_posten_transfer ON openbuch_ueberweisung_posten (transfer_id);
CREATE INDEX openbuch_ueberweisung_posten_beleg ON openbuch_ueberweisung_posten (document_id);
CREATE INDEX openbuch_ueberweisung_posten_steuer ON openbuch_ueberweisung_posten (steuer);
CREATE TRIGGER openbuch_ueberweisung_posten_append_only BEFORE UPDATE OR DELETE ON openbuch_ueberweisung_posten
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_ueberweisung_posten_audit AFTER INSERT ON openbuch_ueberweisung_posten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_ueberweisung_posten_no_truncate BEFORE TRUNCATE ON openbuch_ueberweisung_posten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- „Nicht ausgeführt“ zu einer Überweisung, etwa weil die Datei nie hochgeladen wurde; der letzte Vermerk gilt
CREATE TABLE openbuch_ueberweisung_vermerke (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  end_to_end_id text NOT NULL,
  nicht_ausgefuehrt boolean NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX openbuch_ueberweisung_vermerke_ref ON openbuch_ueberweisung_vermerke (end_to_end_id, created_at DESC);
CREATE TRIGGER openbuch_ueberweisung_vermerke_append_only BEFORE UPDATE OR DELETE ON openbuch_ueberweisung_vermerke
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_ueberweisung_vermerke_audit AFTER INSERT ON openbuch_ueberweisung_vermerke
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_ueberweisung_vermerke_no_truncate BEFORE TRUNCATE ON openbuch_ueberweisung_vermerke
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

CREATE TABLE openbuch_ueberweisungsvorlagen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  empfaenger text NOT NULL CHECK (btrim(empfaenger) <> ''),
  iban text NOT NULL CHECK (iban <> ''),
  bic text NOT NULL DEFAULT '',
  betrag bigint CHECK (betrag BETWEEN 1 AND 99999999999),
  zweck text NOT NULL DEFAULT '' CHECK (char_length(zweck) <= 140),
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX openbuch_ueberweisungsvorlagen_name ON openbuch_ueberweisungsvorlagen (lower(btrim(name)));
CREATE TRIGGER openbuch_ueberweisungsvorlagen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_ueberweisungsvorlagen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_ueberweisungsvorlagen_no_truncate BEFORE TRUNCATE ON openbuch_ueberweisungsvorlagen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- IBANs, an die nichts gehen darf
CREATE TABLE openbuch_iban_sperren (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  iban text NOT NULL UNIQUE,
  grund text NOT NULL DEFAULT '' CHECK (char_length(grund) <= 200),
  quelle text NOT NULL CHECK (quelle IN ('eigen', 'csv')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_iban_sperren_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_iban_sperren
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_iban_sperren_no_truncate BEFORE TRUNCATE ON openbuch_iban_sperren
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Einstellungen zum Bezahlen je Bankkonto
CREATE TABLE openbuch_zahlungskonten (
  id uuid PRIMARY KEY REFERENCES bank_accounts(id),
  sammelbuchung boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_zahlungskonten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_zahlungskonten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zahlungskonten_no_truncate BEFORE TRUNCATE ON openbuch_zahlungskonten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

DO $do$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    format('SELECT %L::text[]', haben_audited_append_only_tables() || ARRAY['openbuch_ueberweisung_posten', 'openbuch_ueberweisung_vermerke'])
  );
END
$do$;
