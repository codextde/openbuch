-- Ergebnis der Prüfung einer E-Rechnung (EN 16931, XRechnung), je Datei und Fassung der Regeln eine Zeile
CREATE TABLE openbuch_e_rechnung_pruefungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  pruefsumme text NOT NULL,
  fassung smallint NOT NULL,
  befunde jsonb NOT NULL,
  -- Befunde der amtlichen Regeln von CEN und KoSIT; sie laufen in einem eigenen Prozess und kommen später dazu
  amtlich jsonb,
  amtlich_stand text NOT NULL DEFAULT 'offen' CHECK (amtlich_stand IN ('offen', 'geprueft', 'entfaellt', 'abgebrochen')),
  geprueft_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, pruefsumme, fassung)
);
CREATE TRIGGER openbuch_e_rechnung_pruefungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_e_rechnung_pruefungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_e_rechnung_pruefungen_no_truncate BEFORE TRUNCATE ON openbuch_e_rechnung_pruefungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Bitte um Korrektur an den Lieferanten; der Versand selbst steht in mail_log
CREATE TABLE openbuch_beleg_anforderungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  empfaenger text NOT NULL,
  betreff text NOT NULL,
  nachricht text NOT NULL,
  gesendet_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_beleg_anforderungen_document ON openbuch_beleg_anforderungen (document_id);
CREATE TRIGGER openbuch_beleg_anforderungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_beleg_anforderungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_beleg_anforderungen_no_truncate BEFORE TRUNCATE ON openbuch_beleg_anforderungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Angaben am Beleg, die auch nach dem Buchen änderbar bleiben und nichts am Buchungssatz ändern
CREATE TABLE openbuch_beleg_angaben (
  document_id uuid PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
  skonto_satz smallint,
  skonto_bis date,
  archiviert_at timestamptz,
  -- Vorsteueranteile vor „Ohne Vorsteuer buchen“, für den Weg zurück
  vorsteuer_vorher jsonb,
  geaendert_at timestamptz NOT NULL DEFAULT now(),
  CHECK (skonto_satz IS NULL OR skonto_satz BETWEEN 1 AND 9999),
  CHECK ((skonto_satz IS NULL) = (skonto_bis IS NULL))
);
CREATE TRIGGER openbuch_beleg_angaben_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_beleg_angaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_beleg_angaben_no_truncate BEFORE TRUNCATE ON openbuch_beleg_angaben
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Weitere Dateien eines Belegs. Die erste bleibt documents.sha256; an einem gebuchten Beleg kommen Dateien nur noch dazu
CREATE TABLE openbuch_beleg_dateien (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  sha256 text NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size integer NOT NULL,
  nach_buchung boolean NOT NULL,
  hinzugefuegt_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, sha256)
);
CREATE INDEX openbuch_beleg_dateien_sha256 ON openbuch_beleg_dateien (sha256);
CREATE FUNCTION haben_openbuch_beleg_dateien_schutz() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  gebucht boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Dateien eines Belegs lassen sich nicht ändern' USING ERRCODE = 'check_violation';
  END IF;
  SELECT locked_at IS NOT NULL INTO gebucht FROM documents WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.document_id ELSE NEW.document_id END;
  IF TG_OP = 'DELETE' THEN
    IF gebucht THEN
      RAISE EXCEPTION 'Dateien eines gebuchten Belegs lassen sich nicht entfernen' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  -- Ob die Datei erst nach dem Buchen kam, sagt der Beleg selbst, nicht der Aufrufer
  NEW.nach_buchung := coalesce(gebucht, false);
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_beleg_dateien_schutz BEFORE INSERT OR UPDATE OR DELETE ON openbuch_beleg_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_beleg_dateien_schutz();
CREATE TRIGGER openbuch_beleg_dateien_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_beleg_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_beleg_dateien_no_truncate BEFORE TRUNCATE ON openbuch_beleg_dateien
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Aus welchen Dateien und Seiten eine zusammengestellte Belegdatei entstand; die Ausgangsdateien bleiben gespeichert
CREATE TABLE openbuch_beleg_seiten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  quelle_sha256 text NOT NULL,
  quelle_filename text NOT NULL,
  seiten jsonb NOT NULL,
  -- Prüfsumme der Datei, die daraus entstand: Nur sie ist zusammengestellt, jede andere Datei am Beleg ist selbst ein Original
  ergebnis text NOT NULL,
  erstellt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_beleg_seiten_document ON openbuch_beleg_seiten (document_id);
CREATE INDEX openbuch_beleg_seiten_quelle ON openbuch_beleg_seiten (quelle_sha256);
CREATE TRIGGER openbuch_beleg_seiten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_beleg_seiten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_beleg_seiten_no_truncate BEFORE TRUNCATE ON openbuch_beleg_seiten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Prüfsummen aller Eigenbelege, die OpenBuch schrieb. Eine solche Datei ist keine Rechnung und trägt nie Vorsteuer, gleich an
-- welchem Beleg oder Dauerbeleg sie hängt
CREATE TABLE openbuch_eigenbelege (
  pruefsumme text PRIMARY KEY,
  erstellt_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_eigenbelege_append_only BEFORE UPDATE OR DELETE ON openbuch_eigenbelege
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_eigenbelege_audit AFTER INSERT ON openbuch_eigenbelege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_eigenbelege_no_truncate BEFORE TRUNCATE ON openbuch_eigenbelege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Dateien zu einer Buchung von Hand; nur anhängen wie bei der Buchung selbst
CREATE TABLE openbuch_buchung_dateien (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES journal_entries (id),
  sha256 text NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size integer NOT NULL,
  hinzugefuegt_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entry_id, sha256)
);
CREATE INDEX openbuch_buchung_dateien_sha256 ON openbuch_buchung_dateien (sha256);
CREATE TRIGGER openbuch_buchung_dateien_append_only BEFORE UPDATE OR DELETE ON openbuch_buchung_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_buchung_dateien_audit AFTER INSERT ON openbuch_buchung_dateien
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_buchung_dateien_no_truncate BEFORE TRUNCATE ON openbuch_buchung_dateien
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Dauerbelege, die gleich gebucht werden
ALTER TABLE recurring_documents ADD COLUMN openbuch_gleich_buchen boolean NOT NULL DEFAULT false;
