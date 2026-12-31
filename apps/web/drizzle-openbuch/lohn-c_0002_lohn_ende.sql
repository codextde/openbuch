-- Warum der Lohn in OpenBuch endet: Betrieb geschlossen, letzte Beschäftigung beendet, Insolvenz oder Wechsel des Programms
-- (docs/lohn-ende.md)
CREATE TABLE openbuch_lohn_ende (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  art text NOT NULL CHECK (art IN ('schliessung', 'ohne-beschaeftigte', 'insolvenz', 'programmwechsel')),
  -- Letzter Tag bei Schließung und letzter Beschäftigung, Tag des Beschlusses oder erster Tag im neuen Programm sonst
  tag date NOT NULL,
  notiz text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (art <> 'programmwechsel' OR extract(day FROM tag) = 1)
);

-- Anlässe, die aus dem Ende folgen, gehen mit ihm und sind nur dort zu ändern
ALTER TABLE openbuch_sv_anlaesse ADD COLUMN ende_id uuid REFERENCES openbuch_lohn_ende (id) ON DELETE CASCADE;
CREATE INDEX openbuch_sv_anlaesse_ende ON openbuch_sv_anlaesse (ende_id);
ALTER TABLE openbuch_sv_anlaesse DROP CONSTRAINT openbuch_sv_anlaesse_art_check;
ALTER TABLE openbuch_sv_anlaesse ADD CONSTRAINT openbuch_sv_anlaesse_art_check
  CHECK (art IN ('leistung', 'elternzeit', 'dienst', 'unbezahlt', 'systemwechsel', 'a1', 'insolvenz'));

CREATE TRIGGER openbuch_lohn_ende_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lohn_ende
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohn_ende_no_truncate BEFORE TRUNCATE ON openbuch_lohn_ende
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
