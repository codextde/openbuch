-- Zahlungsbedingungen mit Namen. Belege halten fest, was sie übernommen haben; archiviert wird statt gelöscht, damit ein Kontakt
-- nicht auf nichts verweist.
CREATE TABLE openbuch_payment_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 60),
  payment_term_days smallint NOT NULL CHECK (payment_term_days BETWEEN 0 AND 120),
  skonto jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(skonto) = 'array' AND jsonb_array_length(skonto) <= 3),
  text_de text NOT NULL DEFAULT '' CHECK (char_length(text_de) <= 400),
  text_en text NOT NULL DEFAULT '' CHECK (char_length(text_en) <= 400),
  -- Zahlungsziel und Skonto der Firmendaten sind dieselben (openbuch_company_payment_term)
  is_default boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_payment_terms_default_active CHECK (NOT is_default OR archived_at IS NULL)
);
CREATE UNIQUE INDEX openbuch_payment_terms_name ON openbuch_payment_terms (lower(btrim(name))) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX openbuch_payment_terms_default ON openbuch_payment_terms (is_default) WHERE is_default;

-- Angaben zu Rechnung und Angebot neben den versiegelten Tabellen, je Beleg höchstens eine Zeile, id ist die des Belegs.
-- date_kind: wie das Datum der Leistung heißt; null = Leistungsdatum bzw. Leistungszeitraum
CREATE TABLE openbuch_invoice_extras (
  id uuid PRIMARY KEY REFERENCES invoices(id) ON DELETE CASCADE,
  payment_term jsonb,
  no_giro_code boolean NOT NULL DEFAULT false,
  no_payment_link boolean NOT NULL DEFAULT false,
  title text CHECK (btrim(title) <> '' AND char_length(title) <= 60),
  date_kind text CHECK (date_kind IN ('lieferung', 'rechnungsdatum'))
);
CREATE TABLE openbuch_quote_extras (
  id uuid PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
  payment_term jsonb,
  title text CHECK (btrim(title) <> '' AND char_length(title) <= 60),
  date_kind text CHECK (date_kind IN ('lieferung', 'rechnungsdatum'))
);

CREATE FUNCTION haben_openbuch_invoice_extra_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  beleg uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.id ELSE OLD.id END;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'Die Angaben gehören fest zu Rechnung %', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM invoices WHERE id = beleg AND locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Rechnung % ist festgeschrieben und unveränderlich', beleg USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE FUNCTION haben_openbuch_quote_extra_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  beleg uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.id ELSE OLD.id END;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'Die Angaben gehören fest zu Angebot %', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM quotes WHERE id = beleg AND locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Angebot % ist festgeschrieben und unveränderlich', beleg USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER openbuch_payment_terms_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_payment_terms
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_payment_terms_no_truncate BEFORE TRUNCATE ON openbuch_payment_terms
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_invoice_extras_locked BEFORE INSERT OR UPDATE OR DELETE ON openbuch_invoice_extras
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_invoice_extra_guard();
CREATE TRIGGER openbuch_invoice_extras_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_invoice_extras
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_invoice_extras_no_truncate BEFORE TRUNCATE ON openbuch_invoice_extras
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_quote_extras_locked BEFORE INSERT OR UPDATE OR DELETE ON openbuch_quote_extras
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_quote_extra_guard();
CREATE TRIGGER openbuch_quote_extras_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_quote_extras
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_quote_extras_no_truncate BEFORE TRUNCATE ON openbuch_quote_extras
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

ALTER TABLE recurring_invoices
  ADD COLUMN payment_term jsonb,
  ADD COLUMN no_giro_code boolean NOT NULL DEFAULT false,
  ADD COLUMN no_payment_link boolean NOT NULL DEFAULT false,
  ADD COLUMN title text CHECK (btrim(title) <> '' AND char_length(title) <= 60);

-- Vorgaben: price_mode null am Kontakt = wie die Firma
ALTER TABLE company ADD COLUMN price_mode text NOT NULL DEFAULT 'netto' CHECK (price_mode IN ('netto', 'brutto'));
ALTER TABLE contacts
  ADD COLUMN payment_term_id uuid REFERENCES openbuch_payment_terms(id),
  ADD COLUMN price_mode text CHECK (price_mode IN ('netto', 'brutto')),
  ADD COLUMN no_giro_code boolean NOT NULL DEFAULT false,
  ADD COLUMN no_payment_link boolean NOT NULL DEFAULT false;
CREATE INDEX openbuch_contacts_payment_term ON contacts (payment_term_id) WHERE payment_term_id IS NOT NULL;

-- Kontakt und Firmendaten tragen Tage und Skonto selbst. Ändert sie jemand von Hand, über die API oder den Import, gilt die
-- gewählte Bedingung nicht mehr; ihr Satz nennte sonst falsche Fristen.
CREATE FUNCTION haben_openbuch_contact_payment_term() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM openbuch_payment_terms t
    WHERE t.id = NEW.payment_term_id AND t.payment_term_days = NEW.payment_term_days AND t.skonto = NEW.skonto
  ) THEN
    NEW.payment_term_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_contacts_payment_term BEFORE INSERT OR UPDATE ON contacts
  FOR EACH ROW WHEN (NEW.payment_term_id IS NOT NULL) EXECUTE FUNCTION haben_openbuch_contact_payment_term();
CREATE FUNCTION haben_openbuch_company_payment_term() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE openbuch_payment_terms SET is_default = false, updated_at = now()
  WHERE is_default AND (payment_term_days <> NEW.payment_term_days OR skonto <> NEW.skonto);
  RETURN NULL;
END;
$$;
CREATE TRIGGER openbuch_company_payment_term AFTER UPDATE OF payment_term_days, skonto ON company
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_company_payment_term();

-- Standardtexte auch für Rechnungskorrektur und Stornorechnung und als Einleitung des Lieferscheins
ALTER TABLE text_blocks DROP CONSTRAINT text_blocks_standard_fuer;
ALTER TABLE text_blocks ADD CONSTRAINT text_blocks_standard_fuer CHECK (standard_fuer IS NULL OR standard_fuer IN (
  'rechnung', 'angebot', 'auftragsbestaetigung', 'lieferschein', 'korrektur', 'storno', 'mahnstufe_1', 'mahnstufe_2', 'mahnstufe_3'));
ALTER TABLE text_blocks DROP CONSTRAINT text_blocks_standard_passt;
ALTER TABLE text_blocks ADD CONSTRAINT text_blocks_standard_passt CHECK (standard_fuer IS NULL OR contact_id IS NULL);
ALTER TABLE delivery_note_drafts ADD COLUMN intro text NOT NULL DEFAULT '';
