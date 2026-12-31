-- Überweisung aus einem Topf aufs eigene Rücklagekonto: Welche vorbereitete Umbuchung zu welchem Topf gehört. Der Topf leert sich
-- erst mit der ausgeführten Überweisung, das liest OpenBuch jedes Mal am Kontoauszug und an den Vermerken ab.
CREATE TABLE openbuch_topf_ueberweisungen (
  ueberweisung_id uuid PRIMARY KEY REFERENCES openbuch_ueberweisungen(id) ON DELETE CASCADE,
  topf_id uuid NOT NULL REFERENCES openbuch_toepfe(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_topf_ueberweisungen_topf ON openbuch_topf_ueberweisungen (topf_id);
CREATE TRIGGER openbuch_topf_ueberweisungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_topf_ueberweisungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_topf_ueberweisungen_no_truncate BEFORE TRUNCATE ON openbuch_topf_ueberweisungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
