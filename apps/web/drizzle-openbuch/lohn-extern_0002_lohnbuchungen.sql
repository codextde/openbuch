-- Lohn aus der Abrechnung eines Lohnbüros oder einer Kanzlei (docs/lohnbuero.md): je Monat und Lauf eine Buchung mit ihren
-- Zeilen. Gebucht ist gebucht: Alle vier Tabellen nehmen nur neue Zeilen an, eine Korrektur ist ein Storno und eine neue Buchung.
CREATE TABLE openbuch_lohnbuchungen (
  id uuid PRIMARY KEY,
  -- Erster Tag des Abrechnungsmonats; gebucht wird am letzten
  monat date NOT NULL CHECK (extract(day FROM monat) = 1),
  -- Tag der Auszahlung: Nach ihm richten sich Anmeldungszeitraum der Lohnsteuer und Liquiditätsvorschau
  zahltag date NOT NULL CHECK (zahltag >= monat AND zahltag < monat + interval '3 months'),
  bezeichnung text NOT NULL DEFAULT '' CHECK (char_length(bezeichnung) <= 80),
  quelle text NOT NULL CHECK (quelle IN ('manuell', 'datev', 'csv')),
  -- Die stornierte Buchung, die diese berichtigt
  ersetzt_id uuid UNIQUE REFERENCES openbuch_lohnbuchungen (id),
  angelegt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_lohnbuchungen_monat ON openbuch_lohnbuchungen (monat);

CREATE TABLE openbuch_lohnbuchung_zeilen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lohnbuchung_id uuid NOT NULL REFERENCES openbuch_lohnbuchungen (id),
  position smallint NOT NULL CHECK (position >= 0),
  art text NOT NULL,
  betrag integer NOT NULL,
  text text CHECK (char_length(text) BETWEEN 1 AND 120),
  -- Bruttowert für die Umsatzsteuer, wenn er vom Betrag abweicht
  ust_brutto integer,
  kost1 text,
  kost2 text,
  UNIQUE (lohnbuchung_id, position)
);

CREATE TABLE openbuch_lohnbuchung_stornos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lohnbuchung_id uuid NOT NULL UNIQUE REFERENCES openbuch_lohnbuchungen (id),
  grund text NOT NULL CHECK (char_length(btrim(grund)) BETWEEN 1 AND 500),
  storniert_at timestamptz NOT NULL DEFAULT now()
);

-- Abrechnungsunterlagen und die eingelesene Datei; sie lassen sich auch nach dem Buchen ergänzen
CREATE TABLE openbuch_lohnbuchung_dateien (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lohnbuchung_id uuid NOT NULL REFERENCES openbuch_lohnbuchungen (id),
  sha256 text NOT NULL,
  filename text NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 255),
  mime_type text NOT NULL,
  size integer NOT NULL CHECK (size > 0),
  hinzugefuegt_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lohnbuchung_id, sha256)
);
CREATE INDEX openbuch_lohnbuchung_dateien_sha256 ON openbuch_lohnbuchung_dateien (sha256);

DO $$
DECLARE
  tabelle text;
  tabellen text[] := ARRAY['openbuch_lohnbuchungen', 'openbuch_lohnbuchung_zeilen', 'openbuch_lohnbuchung_stornos', 'openbuch_lohnbuchung_dateien'];
  alle text[];
BEGIN
  FOREACH tabelle IN ARRAY tabellen LOOP
    EXECUTE format('CREATE TRIGGER %1$s_append_only BEFORE UPDATE OR DELETE ON %1$I FOR EACH ROW EXECUTE FUNCTION haben_append_only()', tabelle);
    EXECUTE format('CREATE TRIGGER %1$s_audit AFTER INSERT ON %1$I FOR EACH ROW EXECUTE FUNCTION haben_audit()', tabelle);
    EXECUTE format('CREATE TRIGGER %1$s_no_truncate BEFORE TRUNCATE ON %1$I FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate()', tabelle);
  END LOOP;
  -- Die Liste ergänzen statt ersetzen: Auch andere eigene Migrationen tragen hier Tabellen ein
  SELECT array_agg(DISTINCT t ORDER BY t) INTO alle FROM unnest(haben_audited_append_only_tables() || tabellen) t;
  EXECUTE format('CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    'SELECT ' || quote_literal(alle::text) || '::text[]');
END $$;

-- Zeilen gehören zu ihrer Buchung: Nach deren Transaktion kommt keine mehr dazu
CREATE FUNCTION haben_openbuch_lohnbuchung_zeile_geschlossen() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM openbuch_lohnbuchungen WHERE id = NEW.lohnbuchung_id AND angelegt_at = now()) THEN
    RAISE EXCEPTION 'Lohnbuchung % ist gebucht und nimmt keine Zeilen mehr an', NEW.lohnbuchung_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_lohnbuchung_zeilen_geschlossen BEFORE INSERT ON openbuch_lohnbuchung_zeilen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_lohnbuchung_zeile_geschlossen();
