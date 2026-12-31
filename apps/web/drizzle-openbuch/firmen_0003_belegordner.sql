-- Belegordner: OpenBuch holt Belege aus einem Ordner auf dem Server oder über WebDAV und verschiebt sie danach in einen Unterordner
CREATE TABLE openbuch_belegordner (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  art text NOT NULL CHECK (art IN ('ordner', 'webdav')),
  name text NOT NULL CHECK (btrim(name) <> ''),
  -- Unterordner des freigegebenen Ordners (leer: er selbst) oder Adresse des WebDAV-Ordners
  adresse text NOT NULL,
  benutzer text NOT NULL DEFAULT '',
  ciphertext bytea,
  -- Unterordner für übernommene Dateien
  ziel text NOT NULL DEFAULT 'Übernommen' CHECK (btrim(ziel) <> ''),
  aktiv boolean NOT NULL DEFAULT true,
  letzter_lauf timestamptz,
  letzter_fehler text NOT NULL DEFAULT '',
  -- Gesetzt, solange ein Lauf den Ordner hat; nach einer Stunde gilt er als abgebrochen
  laeuft_seit timestamptz,
  angelegt_am timestamptz NOT NULL DEFAULT now(),
  UNIQUE (art, adresse),
  CHECK (art = 'webdav' OR ciphertext IS NULL)
);
CREATE TRIGGER openbuch_belegordner_audit AFTER INSERT OR DELETE OR UPDATE OF name, adresse, benutzer, ciphertext, ziel, aktiv
  ON openbuch_belegordner FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_belegordner_no_truncate BEFORE TRUNCATE ON openbuch_belegordner FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
-- Was aus welcher Datei wurde. kennzeichen (Größe und Zeit oder ETag) erkennt dieselbe Datei wieder, wenn sie liegen blieb
CREATE TABLE openbuch_belegordner_dateien (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ordner_id uuid NOT NULL REFERENCES openbuch_belegordner (id) ON DELETE CASCADE,
  name text NOT NULL,
  kennzeichen text NOT NULL,
  sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  ergebnis text NOT NULL CHECK (ergebnis IN ('uebernommen', 'doppelt', 'abgelehnt')),
  grund text NOT NULL DEFAULT '',
  document_id uuid REFERENCES documents (id) ON DELETE SET NULL,
  -- Liegt im Unterordner; ist sie wieder da, hat sie jemand zurückgelegt
  abgelegt boolean NOT NULL DEFAULT false,
  am timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ordner_id, name, kennzeichen)
);
CREATE INDEX openbuch_belegordner_dateien_am ON openbuch_belegordner_dateien (ordner_id, am DESC);
CREATE INDEX openbuch_belegordner_dateien_document ON openbuch_belegordner_dateien (document_id);
