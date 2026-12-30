-- Personalakte (docs/lohn-personalakte.md): hochgeladene Unterlagen je Person. Was OpenBuch selbst erzeugt, etwa die
-- Entgeltabrechnung, steht nicht hier; die Seite zeigt es dazu.
CREATE TABLE openbuch_personalakte (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Ohne CASCADE: Eine Person mit Unterlagen lässt sich nicht löschen
  employee_id uuid NOT NULL REFERENCES employees (id),
  art text NOT NULL CHECK (art <> ''),
  bezeichnung text NOT NULL DEFAULT '',
  -- Tag, Monat oder Jahr, zu dem das Dokument gehört
  zeit text NOT NULL CHECK (zeit ~ '^[0-9]{4}(-(0[1-9]|1[0-2])(-[0-3][0-9])?)?$'),
  sha256 text NOT NULL,
  filename text NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 255),
  mime_type text NOT NULL,
  size integer NOT NULL CHECK (size > 0),
  abwesenheit_id uuid REFERENCES openbuch_abwesenheiten (id) ON DELETE SET NULL,
  papierkorb_at timestamptz,
  papierkorb_grund text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, sha256)
);
CREATE INDEX openbuch_personalakte_sha256 ON openbuch_personalakte (sha256);

-- Die Datei und die Person bleiben, wie sie sind; endgültig gelöscht wird nur aus dem Papierkorb
CREATE FUNCTION haben_openbuch_personalakte_schutz() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.papierkorb_at IS NULL THEN
      RAISE EXCEPTION 'Ein Dokument der Personalakte kommt zuerst in den Papierkorb' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.employee_id, NEW.sha256, NEW.filename, NEW.mime_type, NEW.size, NEW.created_at)
    IS DISTINCT FROM (OLD.employee_id, OLD.sha256, OLD.filename, OLD.mime_type, OLD.size, OLD.created_at) THEN
    RAISE EXCEPTION 'Datei und Person eines Dokuments der Personalakte lassen sich nicht ändern' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_personalakte_schutz BEFORE UPDATE OR DELETE ON openbuch_personalakte
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_personalakte_schutz();

-- Eine fehlende Unterlage, die bewusst fehlt oder woanders liegt
CREATE TABLE openbuch_personalakte_vermerke (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art <> ''),
  notiz text NOT NULL CHECK (char_length(btrim(notiz)) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, art)
);

-- Wer welches Dokument geöffnet oder heruntergeladen hat. Ohne Verweis, damit der Eintrag auch nach dem Löschen bleibt
CREATE TABLE openbuch_personalakte_zugriffe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  dokument_id uuid,
  gegenstand text NOT NULL,
  art text NOT NULL CHECK (art IN ('angesehen', 'heruntergeladen')),
  user_id text NOT NULL,
  zugriff_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_personalakte_zugriffe_employee ON openbuch_personalakte_zugriffe (employee_id, zugriff_at DESC);

CREATE TRIGGER openbuch_personalakte_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_personalakte
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_personalakte_no_truncate BEFORE TRUNCATE ON openbuch_personalakte
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_personalakte_vermerke_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_personalakte_vermerke
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_personalakte_vermerke_no_truncate BEFORE TRUNCATE ON openbuch_personalakte_vermerke
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_personalakte_zugriffe_append_only BEFORE UPDATE OR DELETE ON openbuch_personalakte_zugriffe
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_personalakte_zugriffe_audit AFTER INSERT ON openbuch_personalakte_zugriffe
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_personalakte_zugriffe_no_truncate BEFORE TRUNCATE ON openbuch_personalakte_zugriffe
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
