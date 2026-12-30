-- Grundlage: 0677_anlage_nachtraeglich_trigger.sql
-- Ein zurückgenommenes Jahr nimmt wieder nachträgliche Anschaffungskosten an.
CREATE OR REPLACE FUNCTION haben_reject_booked_addition() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM asset_depreciations d WHERE d.asset_id = NEW.asset_id AND d.year >= haben_wirtschaftsjahr(NEW.date)
       AND NOT EXISTS (SELECT 1 FROM openbuch_anlagen_afa_storno s WHERE s.depreciation_id = d.id)
  ) THEN
    RAISE EXCEPTION 'Anlage %: Für das Jahr der nachträglichen Anschaffungskosten ist die AfA schon gebucht', NEW.asset_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
