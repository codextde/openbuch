-- Vom KI-Assistenten vorbereitete Auftragsbestätigungen: Einen Entwurf im Bestand gibt es dafür nicht, hier liegt die Eingabe,
-- bis der Inhaber sie in OpenBuch prüft und festschreibt. Die Bestätigung bekommt dann dieselbe ID.
CREATE TABLE openbuch_auftrag_entwuerfe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id uuid NOT NULL REFERENCES mcp_tokens (id) ON DELETE CASCADE,
  kennung text NOT NULL CHECK (length(kennung) BETWEEN 1 AND 60),
  eingabe jsonb NOT NULL,
  verworfen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_auftrag_entwuerfe_kennung UNIQUE (token_id, kennung)
);
CREATE TRIGGER openbuch_auftrag_entwuerfe_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_auftrag_entwuerfe
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_auftrag_entwuerfe_no_truncate BEFORE TRUNCATE ON openbuch_auftrag_entwuerfe
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Links zum Hochladen von Belegen, die der KI-Assistent dem Nutzer gibt: kurz gültig, für wenige Dateien, ohne Anmeldung.
-- Das Token leitet OpenBuch aus der ID und seinem Geheimnis ab, gespeichert ist es nirgends.
CREATE TABLE openbuch_upload_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id uuid NOT NULL REFERENCES mcp_tokens (id) ON DELETE CASCADE,
  kennung text NOT NULL CHECK (length(kennung) BETWEEN 1 AND 60),
  dateien smallint NOT NULL CHECK (dateien BETWEEN 1 AND 20),
  verbraucht smallint NOT NULL DEFAULT 0 CHECK (verbraucht BETWEEN 0 AND dateien),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_upload_links_kennung UNIQUE (token_id, kennung)
);
CREATE TRIGGER openbuch_upload_links_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_upload_links
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_upload_links_no_truncate BEFORE TRUNCATE ON openbuch_upload_links
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Welche Belege über einen Link kamen, damit der Assistent mit ihnen weiterarbeiten kann
CREATE TABLE openbuch_upload_belege (
  link_id uuid NOT NULL REFERENCES openbuch_upload_links (id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_upload_belege_pkey PRIMARY KEY (link_id, document_id)
);
CREATE INDEX openbuch_upload_belege_document ON openbuch_upload_belege (document_id);
