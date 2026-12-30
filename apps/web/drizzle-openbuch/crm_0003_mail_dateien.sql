-- Was als Datei mit einer E-Mail hinausging: Name, Größe und Prüfsumme (SHA-256) zu jedem Anhang. `mail_log` nennt nur Namen.
-- `herkunft`: Dokument samt seinen Anhängen, Unterlage des Kontakts oder nur für diese E-Mail gewählt
CREATE TABLE openbuch_mail_dateien (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mail_id uuid NOT NULL REFERENCES mail_log(id),
  position smallint NOT NULL,
  name text NOT NULL,
  groesse bigint NOT NULL CHECK (groesse >= 0),
  pruefsumme text NOT NULL CHECK (pruefsumme ~ '^[0-9a-f]{64}$'),
  herkunft text NOT NULL CHECK (herkunft IN ('dokument', 'unterlage', 'einmalig')),
  UNIQUE (mail_id, position)
);
CREATE TRIGGER openbuch_mail_dateien_append_only BEFORE UPDATE OR DELETE ON openbuch_mail_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_mail_dateien_audit AFTER INSERT ON openbuch_mail_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mail_dateien_no_truncate BEFORE TRUNCATE ON openbuch_mail_dateien
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Unterlagen, die mit einem geplanten Versand (`scheduled_mails`) mitgehen. Ohne Fremdschlüssel auf die Unterlage: Ist sie bis
-- zum Termin gelöscht, geht die E-Mail nicht ohne sie hinaus, sondern scheitert mit dem Grund
CREATE TABLE openbuch_geplante_unterlagen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheduled_mail_id uuid NOT NULL REFERENCES scheduled_mails(id) ON DELETE CASCADE,
  contact_file_id uuid NOT NULL,
  UNIQUE (scheduled_mail_id, contact_file_id)
);
CREATE TRIGGER openbuch_geplante_unterlagen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_geplante_unterlagen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_geplante_unterlagen_no_truncate BEFORE TRUNCATE ON openbuch_geplante_unterlagen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
