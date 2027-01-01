-- Grundlage: 0562_regelbesteuerung_ohne_kleinunternehmer.sql
-- Der Kontenrahmen wechselt zu Beginn eines Wirtschaftsjahres, auch wenn es nicht im Januar beginnt.
CREATE OR REPLACE FUNCTION haben_check_company_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  this_year integer;
  heute date := (now() AT TIME ZONE 'Europe/Berlin')::date;
  letzter kleinunternehmer_changes;
  wechsel date;
  von date;
BEGIN
  IF NOT NEW.kleinunternehmer AND NEW.regelbesteuerung_ab IS DISTINCT FROM OLD.regelbesteuerung_ab THEN
    PERFORM haben_lock_audit_chain();
    IF NEW.regelbesteuerung_ab > heute THEN
      RAISE EXCEPTION 'Regelbesteuerung ab: Der Tag % liegt in der Zukunft.', NEW.regelbesteuerung_ab
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT isfinite(NEW.regelbesteuerung_ab) OR NEW.regelbesteuerung_ab < '0001-01-01' THEN
      RAISE EXCEPTION 'Regelbesteuerung ab: Der Tag % ist ungültig.', NEW.regelbesteuerung_ab
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.regelbesteuerung_ab IS NULL THEN
      RAISE EXCEPTION 'Regelbesteuerung ab: Ein angegebener Tag (%) lässt sich nicht entfernen, nur verschieben.', OLD.regelbesteuerung_ab
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO letzter FROM kleinunternehmer_changes WHERE kleinunternehmer ORDER BY id DESC LIMIT 1;
    IF letzter.id IS NULL AND NOT OLD.kleinunternehmer THEN
      -- Nie Kleinunternehmer (#3540): Vor dem Wechsel gilt durch den Tag der Kleinunternehmer, ab ihm wie bisher die
      -- Regelbesteuerung. Geprüft werden nur die Tage, deren Stand sich ändert. Den bisherigen Tag kennt nach Löschen und
      -- Neuanlegen der Firmendaten noch der Verlauf.
      wechsel := coalesce(OLD.regelbesteuerung_ab, (
        SELECT effective_date FROM kleinunternehmer_changes WHERE explicit_date ORDER BY id DESC LIMIT 1));
      IF NEW.regelbesteuerung_ab < wechsel THEN
        -- Kleinunternehmer wird zur Regelbesteuerung: Alles Festgehaltene sperrt
        IF EXISTS (SELECT FROM haben_regelbesteuerung_festgehalten(NEW.regelbesteuerung_ab, wechsel - 1)) THEN
          RAISE EXCEPTION 'Regelbesteuerung ab: Ab dem % ist unter dem bisherigen Stand schon gebucht, eine Rechnung festgeschrieben oder eine Voranmeldung gesendet.', NEW.regelbesteuerung_ab
            USING ERRCODE = 'check_violation';
        END IF;
      -- Regelbesteuerung wird zum Kleinunternehmer: Nur was dann anders aussähe, sperrt
      ELSIF EXISTS (SELECT FROM haben_regelbesteuerung_festgehalten(wechsel, NEW.regelbesteuerung_ab - 1, true)) THEN
        RAISE EXCEPTION 'Regelbesteuerung ab: Vor dem % galt bisher die Regelbesteuerung, und darunter ist schon gebucht (mit Steuer oder auf einem Erlöskonto), eine Rechnung mit Umsatzsteuer festgeschrieben oder eine Voranmeldung gesendet.', NEW.regelbesteuerung_ab
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      IF NEW.regelbesteuerung_ab <= letzter.effective_date
         AND EXISTS (SELECT 1 FROM kleinunternehmer_changes WHERE id < letzter.id AND NOT kleinunternehmer AND source <> 'reset') THEN
        RAISE EXCEPTION 'Regelbesteuerung ab: Der % liegt nicht nach dem letzten Wechsel zum Kleinunternehmer am %.', NEW.regelbesteuerung_ab, letzter.effective_date
          USING ERRCODE = 'check_violation';
      END IF;
      -- Ohne den bisherigen Tag (auch nach Löschen und Neuanlegen) gilt vorsichtshalber der früheste
      -- gespeicherte Wechsel zur Regelbesteuerung seit dem letzten Einschalten, einschließlich Berichtigungen.
      IF NOT OLD.kleinunternehmer THEN
        wechsel := coalesce(OLD.regelbesteuerung_ab, (
          SELECT min(effective_date) FROM kleinunternehmer_changes WHERE id > letzter.id AND NOT kleinunternehmer));
      END IF;
      von := least(NEW.regelbesteuerung_ab, wechsel);
      IF EXISTS (SELECT FROM haben_regelbesteuerung_festgehalten(von, NULL)) THEN
        RAISE EXCEPTION 'Regelbesteuerung ab: Ab dem % ist unter dem bisherigen Stand schon gebucht, eine Rechnung festgeschrieben oder eine Voranmeldung gesendet.', von
          USING ERRCODE = 'check_violation';
      END IF;
      -- Am selben Tag wieder ausgeschaltet: Der Tag änderte auch die Zeit davor.
      IF (letzter.id IS NULL OR wechsel <= letzter.effective_date) AND OLD.regelbesteuerung_ab IS NULL
         AND EXISTS (SELECT FROM haben_regelbesteuerung_festgehalten(NULL, NEW.regelbesteuerung_ab - 1)) THEN
        RAISE EXCEPTION 'Regelbesteuerung ab: Vor dem % galt bisher die Regelbesteuerung, und darunter ist schon gebucht, eine Rechnung festgeschrieben oder eine Voranmeldung gesendet.', NEW.regelbesteuerung_ab
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  IF NEW.kontenrahmen IS NOT DISTINCT FROM OLD.kontenrahmen
     AND NEW.versteuerung IS NOT DISTINCT FROM OLD.versteuerung
     AND NOT (NEW.kleinunternehmer AND NOT OLD.kleinunternehmer) THEN
    RETURN NEW;
  END IF;
  PERFORM haben_lock_audit_chain();
  -- OpenBuch: Der Kontenrahmen gilt für ein Wirtschaftsjahr, Versteuerung und Kleinunternehmer für ein Kalenderjahr
  IF NEW.kontenrahmen IS DISTINCT FROM OLD.kontenrahmen AND haben_wirtschaftsjahr_beginn() <> 1 THEN
    IF EXISTS (SELECT 1 FROM journal_entries WHERE date >= haben_wirtschaftsjahr_von(haben_wirtschaftsjahr(heute))) THEN
      RAISE EXCEPTION 'Im Wirtschaftsjahr % gibt es schon Buchungen. Der Kontenrahmen wechselt nur zu Beginn eines Wirtschaftsjahres, bevor darin gebucht wird.', haben_wirtschaftsjahr(heute)
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.versteuerung IS NOT DISTINCT FROM OLD.versteuerung AND NOT (NEW.kleinunternehmer AND NOT OLD.kleinunternehmer) THEN
      RETURN NEW;
    END IF;
  END IF;
  this_year := extract(year FROM heute)::integer;
  IF EXISTS (SELECT 1 FROM journal_entries WHERE date >= make_date(this_year, 1, 1)) THEN
    RAISE EXCEPTION 'Im Jahr % gibt es schon Buchungen. Kontenrahmen, Versteuerung und Kleinunternehmer lassen sich nur zum Jahreswechsel umstellen, bevor im neuen Jahr gebucht wird.', this_year
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
