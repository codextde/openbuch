-- Firmenkarten: Jede Buchung trägt den Beleg für ihre Richtung oder wartet sichtbar auf eine Antwort. Eine falsche Antwort lässt sich
-- umdrehen, und der erste Tag des Abrufs darf später weiter zurückgehen.
ALTER TABLE openbuch_karten_konten
  -- beschriebene Arten oder das Guthaben haben die bestätigte Lesart bewiesen
  ADD COLUMN lesart_belegt boolean NOT NULL DEFAULT false,
  -- Antworten je Art der Buchung: 1 Geld rein, -1 Geld raus, 0 nicht übernehmen
  ADD COLUMN antworten jsonb NOT NULL DEFAULT '{}',
  -- wartende Buchungen und was sie zusammen am Guthaben änderten: Daran prüft OpenBuch die Antworten zu ihnen
  ADD COLUMN proben jsonb NOT NULL DEFAULT '[]',
  -- Guthaben, gegen das die seitdem neu gelieferten Buchungen geprüft werden; steht still, solange eine Frage zur Lesart offen ist
  ADD COLUMN basis bigint,
  ADD COLUMN basis_am timestamptz,
  -- erster Tag des letzten Abrufs; liegt der gewählte davor, zählt, was dazukommt, nicht als Änderung am Guthaben
  ADD COLUMN erster_tag date,
  -- Anfangsbestand, den OpenBuch aus dem Guthaben errechnet hat. Nur diesen passt es später an
  ADD COLUMN anfang_tag date,
  ADD COLUMN anfang_betrag bigint;

CREATE TABLE openbuch_karten_buchungen (
  anbieter text NOT NULL,
  konto text NOT NULL,
  buchung_id text NOT NULL,
  stand text NOT NULL CHECK (stand IN ('gebucht', 'wartet', 'ausgelassen')),
  -- womit die Richtung einer gebuchten belegt ist
  beleg text CHECK (beleg IN ('art', 'guthaben', 'lesart', 'antwort')),
  -- was einer wartenden fehlt
  braucht text CHECK (braucht IN ('lesart', 'art', 'einzeln', 'guthaben', 'hand')),
  grund text NOT NULL DEFAULT '',
  tag date,
  name text NOT NULL DEFAULT '',
  -- Art beim Anbieter mit dem Vorzeichen, mit dem der Betrag kommt
  art text NOT NULL,
  genannt bigint,
  -- was sich dabei am Guthaben änderte, wenn der Anbieter es je Buchung nennt
  unterschied bigint,
  -- Art und Text im Konto, wenn Geld hinausgeht oder hereinkommt
  raus jsonb NOT NULL,
  rein jsonb NOT NULL,
  -- Antwort zu dieser Buchung allein
  antwort smallint CHECK (antwort IN (-1, 0, 1)),
  gesehen_am timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (anbieter, konto, buchung_id),
  CHECK ((stand = 'gebucht') = (beleg IS NOT NULL)),
  CHECK (stand <> 'wartet' OR braucht IS NOT NULL)
);
CREATE INDEX openbuch_karten_buchungen_wartet ON openbuch_karten_buchungen (anbieter, konto) WHERE stand = 'wartet';
CREATE TRIGGER openbuch_karten_buchungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_karten_buchungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_karten_buchungen_no_truncate BEFORE TRUNCATE ON openbuch_karten_buchungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Umgedrehte Bewegungen: Der bisherige Umsatz ist mit einer Gegenzeile verrechnet, dieser steht an seiner Stelle. Der jüngste gilt
CREATE TABLE openbuch_karten_gedreht (
  transaction_id uuid PRIMARY KEY REFERENCES bank_transactions (id),
  movement_id uuid NOT NULL REFERENCES import_movements (id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_karten_gedreht_bewegung ON openbuch_karten_gedreht (movement_id, created_at);
CREATE TRIGGER openbuch_karten_gedreht_append_only BEFORE UPDATE OR DELETE ON openbuch_karten_gedreht
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_karten_gedreht_no_truncate BEFORE TRUNCATE ON openbuch_karten_gedreht
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_karten_gedreht_audit AFTER INSERT ON openbuch_karten_gedreht
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
DO $$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    'SELECT ' || quote_literal(array_append(haben_audited_append_only_tables(), 'openbuch_karten_gedreht')::text) || '::text[]'
  );
END;
$$;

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
    RAISE EXCEPTION 'Dieser Umsatz ist umgedreht; ändere dazu die Antwort unter Einstellungen › Bank.';
  END IF;
  RETURN NEW;
END;
$$;
