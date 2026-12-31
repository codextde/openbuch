-- Grundlage: 0482_bilanzbeginn_schutz.sql
-- Ab dem zweiten Bilanzjahr darf der Kontenrahmen zu Beginn eines Wirtschaftsjahres wechseln.
CREATE OR REPLACE FUNCTION haben_check_transition_company() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE beginn accounting_transitions;
BEGIN
  PERFORM haben_lock_audit_chain();
  SELECT * INTO beginn FROM accounting_transitions LIMIT 1;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Die Gewinnermittlung ist festgeschrieben; die zugehörigen Firmendaten dürfen nicht gelöscht werden.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.bilanz_ab_jahr IS DISTINCT FROM beginn.year OR NEW.bilanz_einstieg IS DISTINCT FROM beginn.kind THEN
    RAISE EXCEPTION 'Die Gewinnermittlung ist festgeschrieben; Jahr und Ausgangslage dürfen nicht geändert werden.' USING ERRCODE = 'check_violation';
  END IF;
  -- OpenBuch: Nach dem ersten Bilanzjahr geht der Wechsel wie bei einer GmbH (haben_check_company_kontenrahmen_kapg)
  IF NEW.kontenrahmen IS DISTINCT FROM OLD.kontenrahmen
     AND haben_wirtschaftsjahr((now() AT TIME ZONE 'Europe/Berlin')::date) <= beginn.year THEN
    RAISE EXCEPTION 'Der Kontenrahmen der geprüften Eröffnungsbilanz bleibt in ihrem ersten Jahr.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
