-- Was eine Person schon gesagt hat, fragt OpenBuch nicht noch einmal.
-- 1. Gehört diese Abbuchung zu diesem Beleg? Bisher stand hier nur das Nein.
ALTER TABLE openbuch_umsatz_ohne_beleg RENAME TO openbuch_umsatz_beleg;
ALTER TABLE openbuch_umsatz_beleg ADD COLUMN gehoert boolean NOT NULL DEFAULT false;
ALTER TABLE openbuch_umsatz_beleg ALTER COLUMN gehoert DROP DEFAULT;
ALTER INDEX openbuch_umsatz_ohne_beleg_pkey RENAME TO openbuch_umsatz_beleg_pkey;
ALTER INDEX openbuch_umsatz_ohne_beleg_beleg RENAME TO openbuch_umsatz_beleg_beleg;
ALTER TRIGGER openbuch_umsatz_ohne_beleg_audit ON openbuch_umsatz_beleg RENAME TO openbuch_umsatz_beleg_audit;
ALTER TRIGGER openbuch_umsatz_ohne_beleg_no_truncate ON openbuch_umsatz_beleg RENAME TO openbuch_umsatz_beleg_no_truncate;
-- 2. Zwei Zahlungen, die gleich aussehen und es nicht sind: Schlüssel wie in der Liste („beleg:<id>“, „frei:<id>“), der kleinere
-- zuerst. Die Bestätigung gilt damit für das Paar und nicht für den Wortlaut des Hinweises. Nur anhängen.
CREATE TABLE openbuch_zahlung_verschieden (
  eine text NOT NULL,
  andere text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (eine, andere),
  CHECK (eine COLLATE "C" < andere COLLATE "C")
);
CREATE INDEX openbuch_zahlung_verschieden_andere ON openbuch_zahlung_verschieden (andere);
CREATE TRIGGER openbuch_zahlung_verschieden_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_zahlung_verschieden
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zahlung_verschieden_no_truncate BEFORE TRUNCATE ON openbuch_zahlung_verschieden
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
