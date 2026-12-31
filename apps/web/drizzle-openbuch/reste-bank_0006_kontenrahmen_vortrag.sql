-- Kontenrahmen zu Beginn eines Wirtschaftsjahres wechseln, auch mit Bilanz: Jedes Bestandskonto des alten Jahres bekommt sein Konto im
-- neuen Rahmen. Die Zuordnung steht fest, sobald im neuen Jahr etwas gebucht ist; gebuchte Jahre bleiben, wie sie sind.
CREATE TABLE openbuch_kontenrahmen_vortraege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ab date NOT NULL,
  von kontenrahmen NOT NULL,
  konto text NOT NULL CHECK (konto ~ '^[0-9]{4,8}$'),
  neues_konto text NOT NULL CHECK (neues_konto ~ '^[0-9]{4,8}$'),
  saldo bigint NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_kontenrahmen_vortraege_einmal UNIQUE (ab, konto)
);

CREATE FUNCTION haben_openbuch_kontenrahmen_vortraege_fest() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  beginn date := CASE WHEN TG_OP = 'INSERT' THEN NEW.ab ELSE OLD.ab END;
BEGIN
  PERFORM haben_lock_audit_chain();
  IF EXISTS (SELECT 1 FROM journal_entries WHERE date >= beginn) THEN
    RAISE EXCEPTION 'Ab dem % ist schon gebucht; die Zuordnung der Vorträge zum neuen Kontenrahmen steht fest.', beginn
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_kontenrahmen_vortraege_fest BEFORE INSERT OR UPDATE OR DELETE ON openbuch_kontenrahmen_vortraege
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_kontenrahmen_vortraege_fest();
CREATE TRIGGER openbuch_kontenrahmen_vortraege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kontenrahmen_vortraege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kontenrahmen_vortraege_no_truncate BEFORE TRUNCATE ON openbuch_kontenrahmen_vortraege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
