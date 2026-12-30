-- Dateiaustausch mit der Steuerberatung. Die Datei liegt wie jeder Beleg im Dokumentenspeicher unter ihrem SHA-256.
CREATE TABLE openbuch_austausch_dateien (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seite text NOT NULL CHECK (seite IN ('firma', 'kanzlei')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  filename text NOT NULL CHECK (btrim(filename) <> ''),
  size integer NOT NULL CHECK (size > 0),
  ordner text NOT NULL DEFAULT '' CHECK (length(ordner) <= 60),
  notiz text NOT NULL DEFAULT '' CHECK (length(notiz) <= 500),
  von text REFERENCES "user"(id) ON DELETE SET NULL,
  name text NOT NULL,
  hochgeladen_at timestamptz NOT NULL DEFAULT now(),
  -- Wann die andere Seite sie zum ersten Mal geöffnet hat; bis dahin ist sie dort neu
  geoeffnet_at timestamptz
);
CREATE INDEX openbuch_austausch_dateien_sha256 ON openbuch_austausch_dateien (sha256);

CREATE TRIGGER openbuch_austausch_dateien_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_austausch_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_austausch_dateien_truncate BEFORE TRUNCATE ON openbuch_austausch_dateien
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
