-- Bankabgleich: Beleg zum Umsatz hochgeladen, Vorschläge ablehnen, eigene Regeln

-- Für welchen Umsatz ein noch nicht gebuchter Beleg hochgeladen ist. Gebucht wird daraus nichts.
CREATE TABLE openbuch_beleg_umsatz (
  document_id uuid PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES bank_transactions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_beleg_umsatz_transaction ON openbuch_beleg_umsatz (transaction_id);
CREATE TRIGGER openbuch_beleg_umsatz_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_beleg_umsatz
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_beleg_umsatz_no_truncate BEFORE TRUNCATE ON openbuch_beleg_umsatz
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- „Vorschlag ablehnen“: kommt für diesen Umsatz nicht wieder. art „posten“ nennt eine Rechnung, einen Beleg oder eine
-- Voranmeldung, „buchung“ eine Buchungsart; mit derselben Gegenpartei zweimal abgelehnt, lernt der Vorschlag sie nicht mehr
CREATE TABLE openbuch_vorschlag_abgelehnt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES bank_transactions(id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('posten', 'buchung')),
  ziel text NOT NULL CHECK (ziel <> ''),
  gegenpartei text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transaction_id, art, ziel)
);
CREATE INDEX openbuch_vorschlag_abgelehnt_gegenpartei ON openbuch_vorschlag_abgelehnt (gegenpartei, ziel) WHERE art = 'buchung';
CREATE TRIGGER openbuch_vorschlag_abgelehnt_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_vorschlag_abgelehnt
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_vorschlag_abgelehnt_no_truncate BEFORE TRUNCATE ON openbuch_vorschlag_abgelehnt
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Eigene Regeln: Umsätze an Name, Zweck, Betrag und Konto erkennen und eine Buchung vorschlagen oder selbst buchen
CREATE TABLE openbuch_bank_regeln (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  aktiv boolean NOT NULL DEFAULT true,
  richtung text NOT NULL CHECK (richtung IN ('eingang', 'ausgang')),
  gegenpartei text NOT NULL DEFAULT '',
  zweck text NOT NULL DEFAULT '',
  betrag_von bigint CHECK (betrag_von > 0),
  betrag_bis bigint CHECK (betrag_bis > 0),
  bank_account_id uuid REFERENCES bank_accounts(id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('kategorie', 'gebuehren', 'zinsertrag', 'privat')),
  kategorie text,
  steuersatz integer,
  own_account_id uuid REFERENCES own_accounts(id) ON DELETE CASCADE,
  kost1_id uuid REFERENCES cost_centers(id) ON DELETE SET NULL,
  kost2_id uuid REFERENCES cost_centers(id) ON DELETE SET NULL,
  automatisch boolean NOT NULL DEFAULT false,
  vorlage text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_bank_regeln_merkmal CHECK (btrim(gegenpartei) <> '' OR btrim(zweck) <> ''),
  CONSTRAINT openbuch_bank_regeln_betrag CHECK (betrag_von <= betrag_bis),
  CONSTRAINT openbuch_bank_regeln_kategorie CHECK ((art = 'kategorie') = (kategorie IS NOT NULL AND steuersatz IS NOT NULL)),
  CONSTRAINT openbuch_bank_regeln_konto CHECK (own_account_id IS NULL OR art = 'kategorie')
);
CREATE TRIGGER openbuch_bank_regeln_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_bank_regeln
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_bank_regeln_no_truncate BEFORE TRUNCATE ON openbuch_bank_regeln
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
