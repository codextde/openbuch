-- Mit mehreren Firmen stehen die Sitzungen in der Zentrale, also in einer anderen Datenbank. Ein Gerät merkt sich dann deren
-- Kennung ohne Fremdschlüssel; mit nur einer Firma endet es weiter von selbst mit seiner Sitzung.
ALTER TABLE openbuch_push_abos ALTER COLUMN session_id DROP NOT NULL;
ALTER TABLE openbuch_push_abos ADD COLUMN zentrale_sitzung text;
ALTER TABLE openbuch_push_abos ADD CONSTRAINT openbuch_push_abos_sitzung CHECK (num_nonnulls(session_id, zentrale_sitzung) = 1);
