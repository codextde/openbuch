-- Reisekosten (docs/reisekosten.md): eine Reise ist Entwurf, bis sie gebucht ist; danach bleibt sie, wie sie ist. Eine Korrektur ist ein
-- Storno und eine neue Reise.
CREATE TABLE openbuch_reisen (
  id uuid PRIMARY KEY,
  -- „RK-2026-0001“, vergeben beim Buchen
  nummer text UNIQUE,
  reisender text NOT NULL CHECK (reisender IN ('inhaber', 'gesellschafter', 'mitarbeiter')),
  employee_id uuid REFERENCES employees (id),
  gbr_partner_number integer REFERENCES gbr_partners (id),
  name text NOT NULL CHECK (char_length(name) <= 200),
  ziel text NOT NULL DEFAULT '' CHECK (char_length(ziel) <= 300),
  anlass text NOT NULL DEFAULT '' CHECK (char_length(anlass) <= 500),
  notiz text NOT NULL DEFAULT '' CHECK (char_length(notiz) <= 1000),
  beginn date NOT NULL,
  ende date NOT NULL CHECK (ende >= beginn),
  -- Uhrzeiten, Reisetage, Fahrten und Ausgaben (Reise in @haben/core)
  angaben jsonb NOT NULL,
  -- Die Abrechnung, wie sie gebucht ist; bis dahin der letzte Stand des Entwurfs
  abrechnung jsonb NOT NULL,
  gesamt bigint NOT NULL,
  kost1_id uuid REFERENCES cost_centers (id),
  -- Die stornierte Reise, die diese berichtigt
  ersetzt_id uuid REFERENCES openbuch_reisen (id),
  gebucht_at timestamptz,
  gebucht_by text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_reisen_person CHECK ((reisender = 'mitarbeiter') = (employee_id IS NOT NULL) AND (gbr_partner_number IS NULL OR reisender = 'inhaber')),
  CONSTRAINT openbuch_reisen_gebucht CHECK (num_nonnulls(nummer, gebucht_at, gebucht_by) IN (0, 3))
);
CREATE INDEX openbuch_reisen_beginn ON openbuch_reisen (beginn DESC);
CREATE INDEX openbuch_reisen_employee ON openbuch_reisen (employee_id);

-- Belege aus „Ausgaben“, die zur Reise gehören. „ausgelegt“: Die reisende Person hat sie bezahlt und bekommt den Betrag zurück
CREATE TABLE openbuch_reise_belege (
  reise_id uuid NOT NULL REFERENCES openbuch_reisen (id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  ausgelegt boolean NOT NULL DEFAULT false,
  PRIMARY KEY (reise_id, document_id)
);
CREATE INDEX openbuch_reise_belege_document ON openbuch_reise_belege (document_id);

CREATE TABLE openbuch_reise_stornos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reise_id uuid NOT NULL UNIQUE REFERENCES openbuch_reisen (id),
  grund text NOT NULL CHECK (char_length(btrim(grund)) BETWEEN 1 AND 500),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION haben_openbuch_reise_gebucht() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.gebucht_at IS NOT NULL THEN
    RAISE EXCEPTION 'Reise % ist gebucht und unveränderlich', OLD.nummer USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
CREATE TRIGGER openbuch_reisen_gebucht BEFORE UPDATE OR DELETE ON openbuch_reisen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_reise_gebucht();

CREATE FUNCTION haben_openbuch_reise_beleg_gebucht() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM openbuch_reisen WHERE id = COALESCE(NEW.reise_id, OLD.reise_id) AND gebucht_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Die Reise ist gebucht, ihre Belege sind unveränderlich' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
CREATE TRIGGER openbuch_reise_belege_gebucht BEFORE INSERT OR UPDATE OR DELETE ON openbuch_reise_belege
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_reise_beleg_gebucht();

CREATE TRIGGER openbuch_reise_stornos_append_only BEFORE UPDATE OR DELETE ON openbuch_reise_stornos
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();

CREATE TRIGGER openbuch_reisen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_reisen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_reise_belege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_reise_belege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_reise_stornos_audit AFTER INSERT ON openbuch_reise_stornos
  FOR EACH ROW EXECUTE FUNCTION haben_audit();

CREATE TRIGGER openbuch_reisen_no_truncate BEFORE TRUNCATE ON openbuch_reisen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_reise_belege_no_truncate BEFORE TRUNCATE ON openbuch_reise_belege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_reise_stornos_no_truncate BEFORE TRUNCATE ON openbuch_reise_stornos
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
