-- Frühere IBANs eines Kontos nach dem Wechsel zu einer anderen Bank oder einer Bankfusion. Das Konto bleibt dasselbe: Umsätze,
-- Buchungen und Zuordnungen hängen an seiner ID. Dateien, Abrufe und Umbuchungen mit der alten IBAN finden es weiter.
CREATE TABLE openbuch_konto_ibans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_account_id uuid NOT NULL REFERENCES bank_accounts (id) ON DELETE CASCADE,
  iban text NOT NULL UNIQUE CHECK (iban <> ''),
  -- letzter Tag mit dieser IBAN
  bis date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_konto_ibans_konto ON openbuch_konto_ibans (bank_account_id);

-- Zahlungspartner, die die neue IBAN schon haben; `partner` ist der Schlüssel aus zahlungspartner() in @haben/core
CREATE TABLE openbuch_iban_meldungen (
  bank_account_id uuid NOT NULL REFERENCES bank_accounts (id) ON DELETE CASCADE,
  iban text NOT NULL CHECK (iban <> ''),
  partner text NOT NULL CHECK (partner <> ''),
  erledigt_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bank_account_id, iban, partner)
);

-- Konten, die im Gesamtstand nicht mitzählen
CREATE TABLE openbuch_konten_ohne_summe (
  bank_account_id uuid PRIMARY KEY REFERENCES bank_accounts (id) ON DELETE CASCADE
);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['openbuch_konto_ibans', 'openbuch_iban_meldungen', 'openbuch_konten_ohne_summe'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION haben_audit()', t || '_audit', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate()', t || '_no_truncate', t);
  END LOOP;
END;
$$;

-- Die Meldung nennt wieder den Index aus Haben, an dem Anwendung und Tests die doppelte Nummer erkennen
CREATE OR REPLACE FUNCTION haben_openbuch_anlage_je_beleg() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.document_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM documents WHERE id = NEW.document_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM assets a WHERE a.document_id = NEW.document_id AND a.id <> NEW.id
       AND coalesce(a.document_asset_number, 1) = coalesce(NEW.document_asset_number, 1)
       AND NOT EXISTS (SELECT 1 FROM openbuch_anlagen_storno s WHERE s.asset_id = a.id)
  ) THEN
    RAISE EXCEPTION 'Zum Beleg % gibt es die Anlage % schon (assets_document_asset_number_key)', NEW.document_id, coalesce(NEW.document_asset_number, 1) USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;
