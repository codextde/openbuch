-- Namen, unter denen ein Lieferant auf seinen Rechnungen steht; gelernt, wenn jemand den Kontakt am Beleg selbst wählt
CREATE TABLE openbuch_kontakt_aliase (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  name text NOT NULL,
  -- Kleingeschrieben und ohne Rechtsform, wie der Vergleich ihn bildet
  schluessel text NOT NULL CHECK (schluessel <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contact_id, schluessel)
);

-- Lieferant, den das Auslesen von selbst verknüpft hat, und woran er erkannt wurde
CREATE TABLE openbuch_lieferanten_erkennung (
  id uuid PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  merkmale text[] NOT NULL
);
CREATE INDEX openbuch_lieferanten_erkennung_kontakt ON openbuch_lieferanten_erkennung (contact_id);

CREATE TRIGGER openbuch_kontakt_aliase_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kontakt_aliase
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kontakt_aliase_no_truncate BEFORE TRUNCATE ON openbuch_kontakt_aliase
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_lieferanten_erkennung_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lieferanten_erkennung
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lieferanten_erkennung_no_truncate BEFORE TRUNCATE ON openbuch_lieferanten_erkennung
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
