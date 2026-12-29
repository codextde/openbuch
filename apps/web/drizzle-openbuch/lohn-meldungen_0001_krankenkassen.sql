-- Krankenkassen als eigene Einträge: Name, Betriebsnummer, Zahlung an die Kasse und die Sätze mit ihrem Beginn. Die
-- Minijob-Zentrale steht mit derselben Betriebsnummer darin, sobald ihre Bankverbindung hinterlegt ist.
CREATE TABLE openbuch_krankenkassen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (name <> ''),
  betriebsnummer text NOT NULL UNIQUE CHECK (betriebsnummer ~ '^[0-9]{8}$'),
  zahlungsart text NOT NULL DEFAULT 'ueberweisung' CHECK (zahlungsart IN ('ueberweisung', 'lastschrift')),
  mandat_am date,
  iban text NOT NULL DEFAULT '',
  umlagekasse text NOT NULL DEFAULT '',
  notiz text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_krankenkassen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_krankenkassen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_krankenkassen_no_truncate BEFORE TRUNCATE ON openbuch_krankenkassen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Sätze in Basispunkten; u1_tarife: [{"erstattung": 7000, "satz": 250}], u1_erstattung ist der gewählte Tarif
CREATE TABLE openbuch_krankenkassen_saetze (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kasse_id uuid NOT NULL REFERENCES openbuch_krankenkassen (id) ON DELETE CASCADE,
  gueltig_ab date NOT NULL CHECK (extract(day FROM gueltig_ab) = 1),
  zusatzbeitrag integer NOT NULL CHECK (zusatzbeitrag BETWEEN 0 AND 10000),
  u1_tarife jsonb NOT NULL DEFAULT '[]',
  u1_erstattung integer CHECK (u1_erstattung BETWEEN 0 AND 10000),
  u2 integer NOT NULL CHECK (u2 BETWEEN 0 AND 10000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kasse_id, gueltig_ab)
);
CREATE TRIGGER openbuch_krankenkassen_saetze_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_krankenkassen_saetze
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_krankenkassen_saetze_no_truncate BEFORE TRUNCATE ON openbuch_krankenkassen_saetze
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
