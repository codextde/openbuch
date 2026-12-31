-- Grundlage: 0482_bilanzbeginn_schutz.sql
-- Dazu OHG, KG, GmbH & Co. KG und eG sowie GbR und PartG ab dem Bilanzbeginn (gewinnermittlungImJahr in @haben/core).
CREATE OR REPLACE FUNCTION haben_check_advance_rechtsform() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM haben_lock_audit_chain();
  IF NOT EXISTS (
    SELECT 1 FROM company WHERE id = 1 AND (
      rechtsform IN ('gmbh', 'ug', 'eg', 'ltd') OR (rechtsform IN ('ohg', 'kg', 'gmbh_co_kg') AND bilanz_ab_jahr IS NULL) OR (
        bilanz_ab_jahr IS NOT NULL
        AND (bilanz_einstieg = 'direkt' OR EXTRACT(YEAR FROM NEW.issue_date) >= bilanz_ab_jahr)
      )
    )
  ) THEN
    RAISE EXCEPTION 'Die Rechtsform wurde während der Festschreibung geändert. Bitte die Anzahlungsanforderung erneut prüfen.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
