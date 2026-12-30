-- Texte von Aufgaben und Kommentaren fehlen im Jahresarchiv. Mit einem Zufallswert in der Zeile lassen sie sich auch nicht am Hash
-- des Eintrags erraten (wie contact_notes in 0695 und 0696)
ALTER TABLE openbuch_aufgaben ADD COLUMN audit_zufall uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE openbuch_kommentare ADD COLUMN audit_zufall uuid NOT NULL DEFAULT gen_random_uuid();
CREATE TRIGGER openbuch_aufgaben_audit_zufall BEFORE INSERT OR UPDATE ON openbuch_aufgaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit_zufall();
CREATE TRIGGER openbuch_kommentare_audit_zufall BEFORE INSERT OR UPDATE ON openbuch_kommentare
  FOR EACH ROW EXECUTE FUNCTION haben_audit_zufall();
