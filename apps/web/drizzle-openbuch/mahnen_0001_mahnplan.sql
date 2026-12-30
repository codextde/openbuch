-- Mahnplan (mahnplanSchema in packages/core): je Stufe Abstand, Frist, Kosten und ob sie vorbereitet oder selbst gesendet wird.
-- company: Vorgabe, null = kein Mahnlauf; contacts: eigener Plan, null = wie die Firma
ALTER TABLE company ADD COLUMN dunning_plan jsonb CHECK (jsonb_typeof(dunning_plan) = 'object');
ALTER TABLE contacts ADD COLUMN dunning_plan jsonb CHECK (jsonb_typeof(dunning_plan) = 'object');

-- Zurückgenommene Mahnungen, id ist die der Mahnung: Sie bleibt als Schreiben stehen, zählt aber nicht mehr für die Stufe
CREATE TABLE openbuch_dunning_withdrawals (
  id uuid PRIMARY KEY REFERENCES dunnings (id),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_dunning_withdrawals_append_only BEFORE UPDATE OR DELETE ON openbuch_dunning_withdrawals
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_dunning_withdrawals_audit AFTER INSERT ON openbuch_dunning_withdrawals
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_dunning_withdrawals_no_truncate BEFORE TRUNCATE ON openbuch_dunning_withdrawals
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
