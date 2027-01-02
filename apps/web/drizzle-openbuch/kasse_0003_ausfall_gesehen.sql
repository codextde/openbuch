-- Der Inhaber hat einen beendeten Ausfall der TSE gesehen: Der Hinweis auf die Belege ohne Signatur steht dann nicht mehr auf der
-- Seite der Ladenkasse. In der Liste für das Finanzamt bleibt der Ausfall.
CREATE TABLE openbuch_ladenkasse_ausfall_gesehen (
  ausfall_id uuid PRIMARY KEY REFERENCES openbuch_ladenkasse_ausfaelle (id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_ladenkasse_ausfall_gesehen_append_only BEFORE UPDATE OR DELETE ON openbuch_ladenkasse_ausfall_gesehen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_ladenkasse_ausfall_gesehen_no_truncate BEFORE TRUNCATE ON openbuch_ladenkasse_ausfall_gesehen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_ladenkasse_ausfall_gesehen_audit AFTER INSERT ON openbuch_ladenkasse_ausfall_gesehen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
