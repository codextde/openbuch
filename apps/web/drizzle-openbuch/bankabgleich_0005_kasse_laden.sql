-- Tageseinnahme einer Kasse laut Z-Bon: hält zusammen, was dazu im Kassenbuch steht. Nur anhängen, aufgehoben wird per
-- Gegenzeile; die Beträge stehen an den Zeilen des Kassenbuchs.
CREATE TABLE openbuch_tageseinnahmen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  z_nummer integer CHECK (z_nummer > 0),
  kasse text NOT NULL DEFAULT '',
  -- Gezähltes Bargeld am Ende des Tages und der Bestand laut Kassenbuch in diesem Moment
  gezaehlt bigint CHECK (gezaehlt >= 0),
  bestand bigint NOT NULL,
  reverses_id uuid UNIQUE REFERENCES openbuch_tageseinnahmen(id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_tageseinnahmen_date ON openbuch_tageseinnahmen (date);

CREATE TABLE openbuch_tageseinnahme_zeilen (
  cash_entry_id uuid PRIMARY KEY REFERENCES cash_entries(id),
  tageseinnahme_id uuid NOT NULL REFERENCES openbuch_tageseinnahmen(id),
  -- Zahlungsanbieter einer Zeile „Kartenzahlungen“
  anbieter text NOT NULL DEFAULT ''
);
CREATE INDEX openbuch_tageseinnahme_zeilen_tag ON openbuch_tageseinnahme_zeilen (tageseinnahme_id);

-- Auszahlung eines Kartenanbieters: Welche Kartenzahlungen der Geldtransit am Bankkonto ausgleicht. Hebt jemand die
-- Zuordnung auf, sind sie wieder offen.
CREATE TABLE openbuch_kartenauszahlungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cash_entry_id uuid NOT NULL REFERENCES cash_entries(id),
  allocation_id uuid NOT NULL REFERENCES allocations(id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cash_entry_id, allocation_id)
);

DO $$
DECLARE tabelle text;
BEGIN
  FOREACH tabelle IN ARRAY ARRAY['openbuch_tageseinnahmen', 'openbuch_tageseinnahme_zeilen', 'openbuch_kartenauszahlungen'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION haben_append_only()', tabelle || '_append_only', tabelle);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate()', tabelle || '_no_truncate', tabelle);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON %I FOR EACH ROW EXECUTE FUNCTION haben_audit()', tabelle || '_audit', tabelle);
    EXECUTE format(
      'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
      'SELECT ' || quote_literal(array_append(haben_audited_append_only_tables(), tabelle)::text) || '::text[]'
    );
  END LOOP;
END;
$$;
