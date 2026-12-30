-- Grundlage: 0440_ek_rechtsform_trigger.sql
-- Dazu der Wechsel unter Personengesellschaften, wenn die Buchungen gleich bleiben (rechtsformBuchungsgleich in @haben/core).
CREATE OR REPLACE FUNCTION haben_check_company_rechtsform() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  personengesellschaften CONSTANT text[] := ARRAY['gbr', 'partg', 'ohg', 'kg', 'gmbh_co_kg'];
BEGIN
  IF NEW.rechtsform IS NOT DISTINCT FROM OLD.rechtsform THEN
    RETURN NEW;
  END IF;
  PERFORM haben_lock_audit_chain();
  -- Nur die Registereintragung desselben Einzelunternehmens ändert keine Buchungslogik (§ 19, § 37a HGB).
  IF OLD.rechtsform IN ('einzelunternehmen', 'ek') AND NEW.rechtsform IN ('einzelunternehmen', 'ek') THEN
    RETURN NEW;
  END IF;
  -- GbR und PartG können EÜR haben, OHG und KG nicht: Zwischen beiden Gruppen nur mit festgeschriebenem Bilanzbeginn
  IF OLD.rechtsform = ANY (personengesellschaften) AND NEW.rechtsform = ANY (personengesellschaften)
     AND (OLD.bilanz_ab_jahr IS NOT NULL OR (OLD.rechtsform IN ('gbr', 'partg')) = (NEW.rechtsform IN ('gbr', 'partg'))) THEN
    RETURN NEW;
  END IF;
  -- Auch ein geprüfter Bilanzbeginn ohne Bestände legt die Rechtsform fest
  IF EXISTS (SELECT 1 FROM journal_entries) OR EXISTS (SELECT 1 FROM accounting_transitions) THEN
    RAISE EXCEPTION 'Es gibt schon Buchungen. Die Rechtsform lässt sich nur vor der ersten Buchung festlegen.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM invoices WHERE status = 'final' AND advance_accounting = 'deferred') THEN
    RAISE EXCEPTION 'Es gibt eine festgeschriebene Anzahlungsanforderung. Die Rechtsform ist damit festgelegt.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
