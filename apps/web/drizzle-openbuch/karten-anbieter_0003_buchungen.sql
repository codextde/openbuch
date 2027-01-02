-- Jede gelesene Buchung eines Kartenanbieters und was OpenBuch daraus macht
CREATE TABLE openbuch_karten_buchungen (
  anbieter text NOT NULL,
  konto text NOT NULL,
  buchung_id text NOT NULL,
  -- davor: liegt vor dem ersten Tag und steckt im Anfangsbestand
  stand text NOT NULL CHECK (stand IN ('wartet', 'gebucht', 'ausgelassen', 'davor')),
  -- was an einer wartenden nicht stimmt, wenn es nicht allein an der Richtung liegt
  grund text NOT NULL DEFAULT '',
  tag date,
  name text NOT NULL DEFAULT '',
  -- Betrag und übliche Richtung der Art, wie der Anbieter sie nennt
  genannt bigint,
  richtung smallint NOT NULL CHECK (richtung IN (-1, 0, 1)),
  umkehrbar boolean NOT NULL,
  -- was sich dabei am Guthaben änderte, wenn der Anbieter es je Buchung nennt
  bewegt bigint,
  -- was im Konto steht oder stehen wird, sobald der Tag es zulässt
  betrag bigint,
  -- Entscheidung eines Menschen: Betrag im Konto, 0 heißt nicht übernehmen
  antwort bigint,
  -- entschieden, bevor eine Lesart belegt war: Danach zählt, was sie sagt
  vorlaeufig boolean NOT NULL DEFAULT false,
  -- wie oft zurückgenommen und neu gelesen; steht in der Kennung der Bewegung (import_movements.source_event_id)
  lesung integer NOT NULL DEFAULT 0,
  -- Art und Text im Konto, wenn Geld hinausgeht oder hereinkommt
  raus jsonb NOT NULL,
  rein jsonb NOT NULL,
  gesehen_am timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (anbieter, konto, buchung_id),
  CHECK (stand <> 'gebucht' OR betrag IS NOT NULL)
);
CREATE INDEX openbuch_karten_buchungen_offen ON openbuch_karten_buchungen (anbieter, konto)
  WHERE stand = 'wartet' OR antwort IS NOT NULL;
CREATE TRIGGER openbuch_karten_buchungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_karten_buchungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_karten_buchungen_no_truncate BEFORE TRUNCATE ON openbuch_karten_buchungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Wie bei der Rücknahme eines Imports: Die Verrechnung mit der Gegenzeile bleibt, sonst stünde der Umsatz in beiden Richtungen da
CREATE OR REPLACE FUNCTION haben_openbuch_ruecknahme_bleibt() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.reverses_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM bank_transactions t
      JOIN openbuch_import_zurueckgenommen z ON t.import_id IN (z.import_id, z.gegen_import_id)
     WHERE t.id IN (NEW.transaction_id, NEW.counter_transaction_id)
  ) THEN
    RAISE EXCEPTION 'Ein zurückgenommener Import lässt sich nicht wiederherstellen; importiere die Datei neu.';
  END IF;
  IF NEW.reverses_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM bank_transactions t JOIN bank_imports i ON i.id = t.import_id
     WHERE t.id IN (NEW.transaction_id, NEW.counter_transaction_id) AND i.format = 'ruecknahme'
  ) THEN
    RAISE EXCEPTION 'Dieser Umsatz ist zurückgenommen und neu gelesen; ändere dazu deine Entscheidung an der Verbindung.';
  END IF;
  RETURN NEW;
END;
$$;
