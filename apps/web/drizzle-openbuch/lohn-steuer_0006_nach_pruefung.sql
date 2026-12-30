-- Womit eine Lohnabrechnung festgeschrieben ist und was sie nicht selbst festhält (docs/lohn-korrektur.md): die Zeiten ohne Lohn
-- des Jahres bis zu ihrem Monat und ein Entgelt, das nur für ihn eingetragen war. payslips ist versiegelt; ältere Abrechnungen
-- haben keine Zeile.
CREATE TABLE openbuch_lohn_grundlagen (
  id uuid PRIMARY KEY REFERENCES payslips (id),
  fehlzeiten jsonb NOT NULL,
  -- Null: das Gehalt aus den Stammdaten, gekürzt um die Zeiten ohne Lohn
  entgelt integer CHECK (entgelt > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_lohn_grundlagen_append_only BEFORE UPDATE OR DELETE ON openbuch_lohn_grundlagen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_lohn_grundlagen_audit AFTER INSERT ON openbuch_lohn_grundlagen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohn_grundlagen_no_truncate BEFORE TRUNCATE ON openbuch_lohn_grundlagen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Personalakte: Art und Zeit entscheiden über die Aufbewahrung. Was ein Dokument vorher war, zählt für sie weiter, bis jemand
-- mit einem Grund sagt, dass es falsch abgelegt war. Im Papierkorb ändert sich daran nichts.
ALTER TABLE openbuch_personalakte
  ADD COLUMN fruehere_angaben jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN aenderung_grund text NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION haben_openbuch_personalakte_schutz() RETURNS trigger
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
  IF (NEW.art, NEW.zeit, NEW.fruehere_angaben) IS DISTINCT FROM (OLD.art, OLD.zeit, OLD.fruehere_angaben) THEN
    IF OLD.papierkorb_at IS NOT NULL THEN
      RAISE EXCEPTION 'Im Papierkorb lässt sich ein Dokument der Personalakte nicht ändern' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT NEW.fruehere_angaben @> (OLD.fruehere_angaben || CASE WHEN (NEW.art, NEW.zeit) IS DISTINCT FROM (OLD.art, OLD.zeit)
        THEN jsonb_build_array(jsonb_build_object('art', OLD.art, 'zeit', OLD.zeit)) ELSE '[]'::jsonb END)
      AND char_length(btrim(NEW.aenderung_grund)) < 3 THEN
      RAISE EXCEPTION 'Eine kürzere Aufbewahrung in der Personalakte braucht einen Grund' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
