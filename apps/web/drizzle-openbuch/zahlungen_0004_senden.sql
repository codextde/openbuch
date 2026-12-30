-- Überweisungen und Daueraufträge über FinTS an die Bank senden

-- Aus, bis der Inhaber es einschaltet; ab zweite_person_ab gibt eine zweite Person frei
CREATE TABLE openbuch_zahlungsverkehr (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  aktiv boolean NOT NULL DEFAULT false,
  zweite_person_ab bigint CHECK (zweite_person_ab BETWEEN 1 AND 99999999999),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_zahlungsverkehr_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_zahlungsverkehr
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zahlungsverkehr_no_truncate BEFORE TRUNCATE ON openbuch_zahlungsverkehr
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Ein Auftrag an die Bank. Eine Überweisungsdatei gehört zu höchstens einem Auftrag; ein Dauerauftrag hat keine Datei
CREATE TABLE openbuch_zahlungsauftraege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid UNIQUE REFERENCES sepa_transfers(id),
  bank_account_id uuid NOT NULL REFERENCES bank_accounts(id),
  -- Kennung aus dem Formular: Derselbe Klick legt je Ausführungstag nur einen Auftrag an
  schluessel uuid NOT NULL,
  art text NOT NULL CHECK (art IN ('ueberweisung', 'termin', 'echtzeit', 'sammler', 'sammler_termin', 'sammler_echtzeit', 'dauerauftrag', 'dauerauftrag_loeschen')),
  summe bigint NOT NULL CHECK (summe > 0),
  anzahl integer NOT NULL CHECK (anzahl > 0),
  ausfuehrung date NOT NULL,
  ohne_abgleich boolean NOT NULL DEFAULT false,
  zweite_person boolean NOT NULL DEFAULT false,
  -- Dauerauftrag: Empfänger, Rhythmus, pain.001 und Nummer bei der Bank
  dauerauftrag jsonb,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (schluessel, ausfuehrung),
  CONSTRAINT openbuch_zahlungsauftraege_inhalt CHECK (
    (art IN ('dauerauftrag', 'dauerauftrag_loeschen')) = (dauerauftrag IS NOT NULL) AND (dauerauftrag IS NULL) = (transfer_id IS NOT NULL)
  )
);
CREATE INDEX openbuch_zahlungsauftraege_zeit ON openbuch_zahlungsauftraege (created_at DESC);
CREATE TRIGGER openbuch_zahlungsauftraege_append_only BEFORE UPDATE OR DELETE ON openbuch_zahlungsauftraege
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_zahlungsauftraege_audit AFTER INSERT ON openbuch_zahlungsauftraege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zahlungsauftraege_no_truncate BEFORE TRUNCATE ON openbuch_zahlungsauftraege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Was mit einem Auftrag geschah; der letzte Schritt gilt. „gesendet“ steht schon da, bevor die Nachricht hinausgeht: Fällt
-- danach etwas aus, ist der Auftrag unklar und nie wieder offen
CREATE TABLE openbuch_zahlungsauftrag_schritte (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auftrag_id uuid NOT NULL REFERENCES openbuch_zahlungsauftraege(id),
  nr integer NOT NULL CHECK (nr > 0),
  stand text NOT NULL CHECK (stand IN ('vorbereitet', 'gesendet', 'abgleich', 'tan', 'angenommen', 'abgelehnt', 'unklar', 'abgebrochen', 'ausgefuehrt', 'nicht_ausgefuehrt')),
  -- Welche Nachricht hinausging: der Auftrag, die Bestätigung des Namensabgleichs oder die Freigabe
  nachricht text CHECK (nachricht IN ('auftrag', 'bestaetigung', 'freigabe')),
  meldung text NOT NULL DEFAULT '',
  -- Rückmeldungen der Bank, Code und Text
  antworten jsonb NOT NULL DEFAULT '[]',
  abgleich jsonb,
  auftragsnummer text,
  -- Bei „tan“: Freigabe in der App der Bank; dort kann jemand auch später noch zustimmen
  entkoppelt boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (auftrag_id, nr),
  CONSTRAINT openbuch_zahlungsauftrag_schritte_nachricht CHECK ((stand = 'gesendet') = (nachricht IS NOT NULL))
);
-- Auftrag und Bestätigung gehen je Auftrag höchstens einmal hinaus
CREATE UNIQUE INDEX openbuch_zahlungsauftrag_einmal ON openbuch_zahlungsauftrag_schritte (auftrag_id, nachricht) WHERE nachricht IN ('auftrag', 'bestaetigung');

CREATE FUNCTION haben_openbuch_auftrag_schritt() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  davor openbuch_zahlungsauftrag_schritte%ROWTYPE;
  erlaubt text[];
BEGIN
  PERFORM 1 FROM openbuch_zahlungsauftraege WHERE id = NEW.auftrag_id FOR UPDATE;
  SELECT * INTO davor FROM openbuch_zahlungsauftrag_schritte WHERE auftrag_id = NEW.auftrag_id ORDER BY nr DESC LIMIT 1;
  erlaubt := CASE coalesce(davor.stand, '')
    WHEN '' THEN ARRAY['vorbereitet']
    WHEN 'vorbereitet' THEN ARRAY['gesendet', 'abgebrochen']
    WHEN 'gesendet' THEN ARRAY['abgleich', 'tan', 'angenommen', 'abgelehnt', 'unklar']
    WHEN 'abgleich' THEN ARRAY['gesendet', 'abgebrochen']
    WHEN 'tan' THEN ARRAY['gesendet', 'abgebrochen', 'unklar']
    WHEN 'unklar' THEN ARRAY['ausgefuehrt', 'nicht_ausgefuehrt']
    ELSE ARRAY[]::text[]
  END;
  IF NEW.nr <> coalesce(davor.nr, 0) + 1 OR NOT NEW.stand = ANY (erlaubt)
    OR (NEW.stand = 'gesendet' AND NEW.nachricht <> CASE davor.stand WHEN 'vorbereitet' THEN 'auftrag' WHEN 'abgleich' THEN 'bestaetigung' ELSE 'freigabe' END)
    OR (NEW.stand = 'abgebrochen' AND davor.entkoppelt) THEN
    RAISE EXCEPTION 'Zahlungsauftrag %: nach „%“ geht „%“ nicht', NEW.auftrag_id, coalesce(davor.stand, 'nichts'), NEW.stand USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_zahlungsauftrag_schritte_folge BEFORE INSERT ON openbuch_zahlungsauftrag_schritte
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_auftrag_schritt();
CREATE TRIGGER openbuch_zahlungsauftrag_schritte_append_only BEFORE UPDATE OR DELETE ON openbuch_zahlungsauftrag_schritte
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_zahlungsauftrag_schritte_audit AFTER INSERT ON openbuch_zahlungsauftrag_schritte
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zahlungsauftrag_schritte_no_truncate BEFORE TRUNCATE ON openbuch_zahlungsauftrag_schritte
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

DO $do$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    format('SELECT %L::text[]', haben_audited_append_only_tables() || ARRAY['openbuch_zahlungsauftraege', 'openbuch_zahlungsauftrag_schritte'])
  );
END
$do$;
