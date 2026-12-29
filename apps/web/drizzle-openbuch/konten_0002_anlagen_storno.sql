-- Zurückgenommene AfA eines Jahres und stornierte Anlagen. Beide Zeilen in asset_depreciations und assets sind versiegelt und
-- bleiben, wie sie sind; was nicht mehr gilt, steht hier. Die Gegenbuchungen stehen im Journal.
CREATE TABLE openbuch_anlagen_afa_storno (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  depreciation_id uuid NOT NULL UNIQUE REFERENCES asset_depreciations(id),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE openbuch_anlagen_storno (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL UNIQUE REFERENCES assets(id),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Zurück geht nur das jüngste geltende Jahr: Die späteren rechnen mit seinem Buchwert
CREATE FUNCTION haben_openbuch_afa_storno() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  anlage uuid;
  jahr smallint;
BEGIN
  SELECT asset_id, year INTO anlage, jahr FROM asset_depreciations WHERE id = NEW.depreciation_id;
  PERFORM 1 FROM assets WHERE id = anlage FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM asset_depreciations d WHERE d.asset_id = anlage AND d.year > jahr
       AND NOT EXISTS (SELECT 1 FROM openbuch_anlagen_afa_storno s WHERE s.depreciation_id = d.id)
  ) THEN
    RAISE EXCEPTION 'Anlage %: Erst die AfA der Jahre nach % zurücknehmen', anlage, jahr USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_anlagen_afa_storno_reihenfolge BEFORE INSERT ON openbuch_anlagen_afa_storno
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_afa_storno();

CREATE FUNCTION haben_openbuch_anlage_storno() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM asset_depreciations d WHERE d.asset_id = NEW.asset_id
       AND NOT EXISTS (SELECT 1 FROM openbuch_anlagen_afa_storno s WHERE s.depreciation_id = d.id)
  ) THEN
    RAISE EXCEPTION 'Anlage %: Erst die gebuchte AfA zurücknehmen', NEW.asset_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_anlagen_storno_afa BEFORE INSERT ON openbuch_anlagen_storno
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_anlage_storno();

-- Statt der eindeutigen Indexe: Ein zurückgenommenes Jahr lässt sich neu buchen, eine stornierte Anlage am selben Beleg neu
-- erfassen. Unter den geltenden Zeilen gibt es weiter nur eine; die Sperre reiht gleichzeitige Buchungen auf.
DROP INDEX asset_depreciations_year;
CREATE INDEX asset_depreciations_year ON asset_depreciations (asset_id, year);
CREATE FUNCTION haben_openbuch_afa_einmal() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM openbuch_anlagen_storno s WHERE s.asset_id = NEW.asset_id) THEN
    RAISE EXCEPTION 'Anlage % ist storniert', NEW.asset_id USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM asset_depreciations d WHERE d.asset_id = NEW.asset_id AND d.year = NEW.year
       AND NOT EXISTS (SELECT 1 FROM openbuch_anlagen_afa_storno s WHERE s.depreciation_id = d.id)
  ) THEN
    RAISE EXCEPTION 'Anlage %: Die AfA für % ist schon gebucht', NEW.asset_id, NEW.year USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_afa_einmal BEFORE INSERT ON asset_depreciations
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_afa_einmal();

DROP INDEX assets_document_asset_number_key;
CREATE INDEX assets_document_asset_number_key ON assets (document_id, coalesce(document_asset_number, 1));
CREATE FUNCTION haben_openbuch_anlage_je_beleg() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
CREATE TRIGGER openbuch_anlage_je_beleg BEFORE INSERT OR UPDATE OF document_id, document_asset_number ON assets
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_anlage_je_beleg();

-- Eine stornierte Anlage ändert sich nicht mehr
CREATE FUNCTION haben_openbuch_anlage_fest() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM openbuch_anlagen_storno s WHERE s.asset_id = OLD.id) THEN
    RAISE EXCEPTION 'Anlage % ist storniert und bleibt unverändert', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER openbuch_anlage_fest BEFORE UPDATE OR DELETE ON assets
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_anlage_fest();

-- Angaben zur Anlage, die nichts an der Buchung ändern und deshalb auch später gehen
CREATE TABLE openbuch_anlagen_angaben (
  asset_id uuid PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  inventarnummer text CHECK (inventarnummer <> ''),
  seriennummer text NOT NULL DEFAULT '',
  standort text NOT NULL DEFAULT '',
  person text NOT NULL DEFAULT '',
  -- Antrieb eines Fahrzeugs für die Anlage AVEÜR; NULL = nicht angegeben
  antrieb text CHECK (antrieb IN ('elektro', 'hybrid', 'andere')),
  -- Stornierte Anlage, die diese ersetzt
  ersetzt_id uuid UNIQUE REFERENCES assets(id)
);
CREATE UNIQUE INDEX openbuch_anlagen_angaben_nummer ON openbuch_anlagen_angaben (lower(inventarnummer));

-- AfA monatlich buchen: `ab` ist der Tag, an dem du es eingeschaltet hast; NULL = einmal im Jahr
CREATE TABLE openbuch_afa_einstellung (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  monatlich_ab date
);
INSERT INTO openbuch_afa_einstellung (id) VALUES (1);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['openbuch_anlagen_afa_storno', 'openbuch_anlagen_storno'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION haben_append_only()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON %I FOR EACH ROW EXECUTE FUNCTION haben_audit()', t || '_audit', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['openbuch_anlagen_angaben', 'openbuch_afa_einstellung'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION haben_audit()', t || '_audit', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['openbuch_anlagen_afa_storno', 'openbuch_anlagen_storno', 'openbuch_anlagen_angaben', 'openbuch_afa_einstellung'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate()', t || '_no_truncate', t);
  END LOOP;
END;
$$;
