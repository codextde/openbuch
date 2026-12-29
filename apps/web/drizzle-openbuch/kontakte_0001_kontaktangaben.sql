-- Eigene GLN in den Firmendaten; zusätzliche Angaben am Kontakt: Name in Teilen, Steuernummer, GLN; Zeilen nur, wo etwas davon steht
ALTER TABLE company ADD COLUMN openbuch_gln text NOT NULL DEFAULT '' CHECK (openbuch_gln ~ '^([0-9]{13})?$');

CREATE TABLE openbuch_kontaktangaben (
  id uuid PRIMARY KEY REFERENCES contacts (id) ON DELETE CASCADE,
  anrede text NOT NULL DEFAULT '' CHECK (length(anrede) <= 25),
  titel text NOT NULL DEFAULT '',
  vorname text NOT NULL DEFAULT '',
  nachname text NOT NULL DEFAULT '',
  steuernummer text NOT NULL DEFAULT '',
  gln text NOT NULL DEFAULT '' CHECK (gln ~ '^([0-9]{13})?$'),
  -- „Laufkundschaft“: Belege an Kunden, die niemand als Kontakt speichert, höchstens ein Kontakt
  systemkontakt text UNIQUE CHECK (systemkontakt IN ('laufkundschaft')),
  -- Dublette: Der Kontakt ist in diesem aufgegangen und bleibt archiviert
  zusammengefuehrt_in uuid REFERENCES contacts (id),
  CHECK (zusammengefuehrt_in IS NULL OR zusammengefuehrt_in <> id)
);
CREATE INDEX openbuch_kontaktangaben_ziel ON openbuch_kontaktangaben (zusammengefuehrt_in) WHERE zusammengefuehrt_in IS NOT NULL;

CREATE TABLE openbuch_personenangaben (
  id uuid PRIMARY KEY REFERENCES contact_persons (id) ON DELETE CASCADE,
  anrede text NOT NULL DEFAULT '' CHECK (length(anrede) <= 25),
  titel text NOT NULL DEFAULT '',
  vorname text NOT NULL DEFAULT '',
  nachname text NOT NULL DEFAULT ''
);

-- Empfänger, der vom Kontakt abweicht: eine andere Rechnungsanschrift oder ein Kunde ohne Kontakt. invoices und quotes sind
-- versiegelt, deshalb eine eigene Tabelle; mit dem Festschreiben steht der Empfänger im Käuferstand des Belegs
CREATE TABLE openbuch_beleg_empfaenger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid UNIQUE REFERENCES invoices (id) ON DELETE CASCADE,
  quote_id uuid UNIQUE REFERENCES quotes (id) ON DELETE CASCADE,
  empfaenger jsonb NOT NULL,
  CHECK (num_nonnulls(invoice_id, quote_id) = 1)
);

-- Kontakt eines festgeschriebenen Belegs an die Laufkundschaft, nachdem jemand den Empfänger als Kontakt gespeichert hat
CREATE TABLE openbuch_beleg_kontakte (
  id uuid PRIMARY KEY,
  tabelle text NOT NULL CHECK (tabelle IN ('invoices', 'quotes')),
  contact_id uuid NOT NULL REFERENCES contacts (id)
);
CREATE INDEX openbuch_beleg_kontakte_kontakt ON openbuch_beleg_kontakte (contact_id);

-- Kontakt, zu dem ein Beleg heute gehört: nachträglich gespeicherter Empfänger, Ziel einer Zusammenführung oder der Kontakt am
-- Beleg. Der festgeschriebene Beleg selbst bleibt unverändert
CREATE FUNCTION haben_openbuch_kontakt(beleg uuid, kontakt uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT k.contact_id FROM openbuch_beleg_kontakte k WHERE k.id = beleg),
    (SELECT a.zusammengefuehrt_in FROM openbuch_kontaktangaben a WHERE a.id = kontakt),
    kontakt
  )
$$;

CREATE TRIGGER openbuch_kontaktangaben_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kontaktangaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kontaktangaben_no_truncate BEFORE TRUNCATE ON openbuch_kontaktangaben
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_personenangaben_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_personenangaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_personenangaben_no_truncate BEFORE TRUNCATE ON openbuch_personenangaben
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_beleg_empfaenger_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_beleg_empfaenger
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_beleg_empfaenger_no_truncate BEFORE TRUNCATE ON openbuch_beleg_empfaenger
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_beleg_kontakte_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_beleg_kontakte
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_beleg_kontakte_no_truncate BEFORE TRUNCATE ON openbuch_beleg_kontakte
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
