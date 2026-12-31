-- Belegordner in OneDrive, Google Drive und Dropbox: je Anbieter (id) ein Konto mit dem eigenen Client des Betreibers. Clientschlüssel,
-- Refresh-Token und die laufende Anmeldung stehen nur in ciphertext, das haben_audit auslässt.
CREATE TABLE openbuch_belegordner_konten (
  id text PRIMARY KEY CHECK (id IN ('onedrive', 'googledrive', 'dropbox')),
  client_id text NOT NULL,
  -- Verzeichnis bei Microsoft; leer = jedes
  tenant text NOT NULL DEFAULT '',
  ciphertext bytea NOT NULL,
  -- E-Mail-Adresse des verbundenen Kontos; leer = nur der Client ist eingetragen
  adresse text,
  -- Kennung des Kontos beim Anbieter, die sich nie ändert
  konto_id text,
  verbunden_am timestamptz,
  -- Der Anbieter hat den Zugriff beendet
  entzogen_am timestamptz,
  -- Woran die letzte Anmeldung scheiterte
  letzter_fehler text NOT NULL DEFAULT '',
  geaendert_am timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(adresse, konto_id, verbunden_am) IN (0, 3)),
  CHECK (entzogen_am IS NULL OR adresse IS NOT NULL)
);
CREATE TRIGGER openbuch_belegordner_konten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_belegordner_konten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_belegordner_konten_no_truncate BEFORE TRUNCATE ON openbuch_belegordner_konten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
-- In der Cloud ist adresse die Kennung des Ordners beim Anbieter, pfad sein Weg zum Anzeigen
ALTER TABLE openbuch_belegordner ADD COLUMN pfad text NOT NULL DEFAULT '';
ALTER TABLE openbuch_belegordner DROP CONSTRAINT openbuch_belegordner_art_check;
ALTER TABLE openbuch_belegordner ADD CONSTRAINT openbuch_belegordner_art_check CHECK (art IN ('ordner', 'webdav', 'onedrive', 'googledrive', 'dropbox'));
