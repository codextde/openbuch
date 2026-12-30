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

-- Kopien gesendeter Briefe lassen sich erst nach der Aufbewahrungsfrist löschen: sechs Jahre ab dem Ende des Jahres, in dem sie
-- hinausgingen (§ 147 Abs. 3 und 4 AO, § 257 Abs. 4 und 5 HGB). Ändern lassen sie sich nie.
CREATE FUNCTION haben_openbuch_mailkopie() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  mail uuid := (to_jsonb(OLD) ->> CASE TG_TABLE_NAME WHEN 'openbuch_mail_contents' THEN 'id' ELSE 'mail_id' END)::uuid;
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
    SELECT 1 FROM mail_log WHERE id = mail
       AND extract(year FROM created_at AT TIME ZONE 'Europe/Berlin') + 6 < extract(year FROM now() AT TIME ZONE 'Europe/Berlin')
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% darf vor Ablauf der Aufbewahrungsfrist nur ergänzt werden', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

-- Was hinausging: der Text und, wo mail_log keinen kennt, der Beleg. id ist die in mail_log
CREATE TABLE openbuch_mail_contents (
  id uuid PRIMARY KEY REFERENCES mail_log (id),
  -- Der Text liegt als Datei: So steht er weder im Änderungsprotokoll noch bei jeder Mahnung einer gemeinsamen E-Mail noch einmal
  body_sha256 text NOT NULL,
  -- Der Mailserver hat nicht geantwortet: Ob die E-Mail ankam, ist offen
  ungewiss boolean NOT NULL DEFAULT false,
  order_confirmation_id uuid REFERENCES order_confirmations (id),
  delivery_note_id uuid REFERENCES delivery_notes (id),
  -- Entwurf einer Rechnung oder eines Angebots, ohne Verweis: Er lässt sich auch nach dem Versand löschen
  draft_id uuid,
  CHECK (num_nonnulls(order_confirmation_id, delivery_note_id, draft_id) <= 1)
);
CREATE INDEX openbuch_mail_contents_order_confirmation ON openbuch_mail_contents (order_confirmation_id);
CREATE INDEX openbuch_mail_contents_delivery_note ON openbuch_mail_contents (delivery_note_id);
CREATE INDEX openbuch_mail_contents_draft ON openbuch_mail_contents (draft_id);
CREATE INDEX openbuch_mail_contents_body ON openbuch_mail_contents (body_sha256);
CREATE TRIGGER openbuch_mail_contents_append_only BEFORE UPDATE OR DELETE ON openbuch_mail_contents
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_mailkopie();
CREATE TRIGGER openbuch_mail_contents_audit AFTER INSERT OR DELETE ON openbuch_mail_contents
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
  -- Woher die Datei kam: vom Beleg, für den Versand hinterlegt oder hochgeladen, aus den Unterlagen am Kontakt
  herkunft text NOT NULL CHECK (herkunft IN ('beleg', 'datei', 'unterlage')),
  UNIQUE (mail_id, position)
);
CREATE INDEX openbuch_mail_content_files_sha256 ON openbuch_mail_content_files (sha256);
CREATE TRIGGER openbuch_mail_content_files_append_only BEFORE UPDATE OR DELETE ON openbuch_mail_content_files
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_mailkopie();
CREATE TRIGGER openbuch_mail_content_files_audit AFTER INSERT OR DELETE ON openbuch_mail_content_files
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mail_content_files_no_truncate BEFORE TRUNCATE ON openbuch_mail_content_files
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Geplanter Versand: gewählte Dateien (null = die der Vorlage) und ob sie an das PDF des Belegs kommen
ALTER TABLE scheduled_mails ADD COLUMN openbuch_files jsonb CHECK (jsonb_typeof(openbuch_files) = 'array');
ALTER TABLE scheduled_mails ADD COLUMN openbuch_into_pdf boolean NOT NULL DEFAULT false;
