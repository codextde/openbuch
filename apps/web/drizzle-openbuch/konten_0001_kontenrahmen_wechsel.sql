-- Eigenes Konto im einen Kontenrahmen und sein Gegenstück im anderen: Nach einem Wechsel buchen Regeln und Vorlagen auf dem
-- neuen Konto, und die Salden alter Jahre lassen sich in den heutigen Nummern zeigen.
CREATE TABLE openbuch_kontenrahmen_konten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  skr03_id uuid NOT NULL UNIQUE REFERENCES own_accounts(id) ON DELETE CASCADE,
  skr04_id uuid NOT NULL UNIQUE REFERENCES own_accounts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (skr03_id <> skr04_id)
);
CREATE TRIGGER openbuch_kontenrahmen_konten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kontenrahmen_konten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kontenrahmen_konten_no_truncate BEFORE TRUNCATE ON openbuch_kontenrahmen_konten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
