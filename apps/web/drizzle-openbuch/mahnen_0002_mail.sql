-- Dateien für den Versand: am Standard einer Vorlage (kind, language), an einer benannten Vorlage (template_id) oder im Formular
-- für eine E-Mail hochgeladen (kind leer)
CREATE TABLE openbuch_mail_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text,
  language text CHECK (language IN ('de', 'en')),
  template_id text,
  filename text NOT NULL,
  mime_type text NOT NULL,
  sha256 text NOT NULL,
  size integer NOT NULL CHECK (size > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind IS NULL) = (language IS NULL)),
  CHECK (template_id IS NULL OR kind IS NOT NULL)
);
CREATE INDEX openbuch_mail_files_sha256 ON openbuch_mail_files (sha256);
CREATE TRIGGER openbuch_mail_files_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_mail_files
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mail_files_no_truncate BEFORE TRUNCATE ON openbuch_mail_files
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Was hinausging: der Text und, wo mail_log keinen kennt, der Beleg. id ist die in mail_log
CREATE TABLE openbuch_mail_contents (
  id uuid PRIMARY KEY REFERENCES mail_log (id),
  body text NOT NULL,
  order_confirmation_id uuid REFERENCES order_confirmations (id),
  delivery_note_id uuid REFERENCES delivery_notes (id),
  -- Entwurf einer Rechnung oder eines Angebots, ohne Verweis: Er lässt sich auch nach dem Versand löschen
  draft_id uuid,
  CHECK (num_nonnulls(order_confirmation_id, delivery_note_id, draft_id) <= 1)
);
CREATE INDEX openbuch_mail_contents_order_confirmation ON openbuch_mail_contents (order_confirmation_id);
CREATE INDEX openbuch_mail_contents_delivery_note ON openbuch_mail_contents (delivery_note_id);
CREATE INDEX openbuch_mail_contents_draft ON openbuch_mail_contents (draft_id);
CREATE TRIGGER openbuch_mail_contents_append_only BEFORE UPDATE OR DELETE ON openbuch_mail_contents
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_mail_contents_audit AFTER INSERT ON openbuch_mail_contents
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mail_contents_no_truncate BEFORE TRUNCATE ON openbuch_mail_contents
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

CREATE TABLE openbuch_mail_content_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mail_id uuid NOT NULL REFERENCES openbuch_mail_contents (id),
  position smallint NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  sha256 text NOT NULL,
  size integer NOT NULL,
  UNIQUE (mail_id, position)
);
CREATE INDEX openbuch_mail_content_files_sha256 ON openbuch_mail_content_files (sha256);
CREATE TRIGGER openbuch_mail_content_files_append_only BEFORE UPDATE OR DELETE ON openbuch_mail_content_files
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_mail_content_files_audit AFTER INSERT ON openbuch_mail_content_files
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mail_content_files_no_truncate BEFORE TRUNCATE ON openbuch_mail_content_files
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Geplanter Versand: gewählte Dateien (null = die der Vorlage) und ob sie an das PDF des Belegs kommen
ALTER TABLE scheduled_mails ADD COLUMN openbuch_files jsonb CHECK (jsonb_typeof(openbuch_files) = 'array');
ALTER TABLE scheduled_mails ADD COLUMN openbuch_into_pdf boolean NOT NULL DEFAULT false;
