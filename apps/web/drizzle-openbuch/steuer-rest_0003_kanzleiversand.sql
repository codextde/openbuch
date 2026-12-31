-- Belege von selbst per E-Mail an die Kanzlei oder ihr Portal weitergeben: eine Zeile mit den Einstellungen
CREATE TABLE openbuch_kanzleiversand (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  aktiv boolean NOT NULL DEFAULT false,
  -- Adresse für Eingangsbelege, Kasse und Direktbuchungen; leer = gehen nicht mit
  adresse_eingang text NOT NULL DEFAULT '' CHECK (length(adresse_eingang) <= 200),
  adresse_ausgang text NOT NULL DEFAULT '' CHECK (length(adresse_ausgang) <= 200),
  -- Belege mit Datum ab diesem Tag
  ab date NOT NULL,
  -- true: erst gebucht, false: sobald erfasst
  nur_gebucht boolean NOT NULL DEFAULT true,
  mit_xml boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_kanzleiversand_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kanzleiversand
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kanzleiversand_no_truncate BEFORE TRUNCATE ON openbuch_kanzleiversand
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Stand je Beleg und Adresse. „laeuft“ steht vor dem Senden: Nach einem Absturz ist offen, ob die E-Mail hinausging
CREATE TABLE openbuch_kanzleisendungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  art text NOT NULL CHECK (art IN ('rechnung', 'beleg', 'direktbuchung', 'kasse')),
  quelle_id uuid NOT NULL,
  -- klein geschrieben: „Belege@“ und „belege@“ sind dasselbe Postfach
  adresse text NOT NULL CHECK (adresse = lower(adresse)),
  status text NOT NULL CHECK (status IN ('laeuft', 'gesendet', 'fehler', 'ungewiss', 'geht_nicht')),
  fehler text,
  -- Fehlversuche, die am Beleg lagen; Störungen des Postfachs zählen nicht
  versuche integer NOT NULL DEFAULT 1,
  gesendet_am timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_kanzleisendungen_einmal UNIQUE (quelle_id, adresse)
);
CREATE TRIGGER openbuch_kanzleisendungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kanzleisendungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kanzleisendungen_no_truncate BEFORE TRUNCATE ON openbuch_kanzleisendungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
