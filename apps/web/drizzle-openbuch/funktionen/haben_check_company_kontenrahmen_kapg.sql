-- Grundlage: 0101_kontenrahmen_kapg.sql
-- Wer bilanziert, wechselt den Kontenrahmen nur zwischen zwei Wirtschaftsjahren: Das alte ist abgeschlossen, im neuen ist noch nichts
-- gebucht. Die Vorträge gehen über openbuch_kontenrahmen_vortraege in den neuen Rahmen. OHG, KG, GmbH & Co. KG und eG bilanzieren
-- immer wie GmbH und UG; bei den übrigen zählt der Beginn der Bilanzierung.
CREATE OR REPLACE FUNCTION haben_check_company_kontenrahmen_kapg() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  jahr integer;
BEGIN
  IF NEW.kontenrahmen IS NOT DISTINCT FROM OLD.kontenrahmen
     OR (OLD.rechtsform IN ('einzelunternehmen', 'ek', 'gbr', 'partg') AND OLD.bilanz_ab_jahr IS NULL) THEN
    RETURN NEW;
  END IF;
  PERFORM haben_lock_audit_chain();
  jahr := haben_wirtschaftsjahr((now() AT TIME ZONE 'Europe/Berlin')::date);
  IF EXISTS (SELECT 1 FROM journal_entries WHERE date >= haben_wirtschaftsjahr_von(jahr)) THEN
    RAISE EXCEPTION 'Im Wirtschaftsjahr % gibt es schon Buchungen. Mit Bilanz wechselt der Kontenrahmen nur, bevor darin gebucht wird.', jahr
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM journal_entries) AND NOT EXISTS (SELECT 1 FROM year_closings WHERE year = jahr - 1) THEN
    RAISE EXCEPTION 'Das Wirtschaftsjahr % ist noch nicht abgeschlossen. Mit Bilanz wechselt der Kontenrahmen erst danach.', jahr - 1
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
