-- Grundlage: 0101_kontenrahmen_kapg.sql
-- OHG, KG, GmbH & Co. KG und eG bilanzieren immer und tragen vor wie GmbH und UG.
CREATE OR REPLACE FUNCTION haben_check_company_kontenrahmen_kapg() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.kontenrahmen IS NOT DISTINCT FROM OLD.kontenrahmen OR OLD.rechtsform IN ('einzelunternehmen', 'ek', 'gbr', 'partg') THEN
    RETURN NEW;
  END IF;
  PERFORM haben_lock_audit_chain();
  IF EXISTS (SELECT 1 FROM journal_entries) THEN
    RAISE EXCEPTION 'Der Kontenrahmen einer Gesellschaft mit Bilanz lässt sich nur vor der ersten Buchung festlegen.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
