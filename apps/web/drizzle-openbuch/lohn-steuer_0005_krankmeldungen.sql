-- Antworten der Krankenkassen auf die Abfrage der Krankmeldung (docs/lohn-krankmeldung.md), je Krankheit eine Zeile je
-- Abfrage oder Bescheinigung. Die Datei dazu liegt in der Personalakte.
CREATE TABLE openbuch_krankmeldungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  abwesenheit_id uuid NOT NULL REFERENCES openbuch_abwesenheiten (id) ON DELETE CASCADE,
  antwort text NOT NULL CHECK (antwort IN ('angefragt', 'da', 'zwischenbescheid', 'fehlt', 'papier')),
  -- Tag der Abfrage oder des Eingangs
  am date NOT NULL,
  von date,
  bis date,
  notiz text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((antwort IN ('da', 'papier')) = (von IS NOT NULL AND bis IS NOT NULL)),
  CHECK (bis IS NULL OR bis >= von)
);
CREATE INDEX openbuch_krankmeldungen_abwesenheit ON openbuch_krankmeldungen (abwesenheit_id);

CREATE TRIGGER openbuch_krankmeldungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_krankmeldungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_krankmeldungen_no_truncate BEFORE TRUNCATE ON openbuch_krankmeldungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
