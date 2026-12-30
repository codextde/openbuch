-- Aufgaben, mit oder ohne Kontakt und Beleg
CREATE TABLE openbuch_aufgaben (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titel text NOT NULL CHECK (length(btrim(titel)) BETWEEN 1 AND 200),
  text text NOT NULL DEFAULT '' CHECK (length(text) <= 5000),
  faellig_am date,
  erinnern_at timestamptz,
  zustaendig text REFERENCES "user"(id) ON DELETE SET NULL,
  -- Mit dem Kontakt oder einem Entwurf verschwindet nur der Bezug, nicht die Aufgabe
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  quote_id uuid REFERENCES quotes(id) ON DELETE SET NULL,
  order_confirmation_id uuid REFERENCES order_confirmations(id) ON DELETE SET NULL,
  delivery_note_id uuid REFERENCES delivery_notes(id) ON DELETE SET NULL,
  invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
  document_id uuid REFERENCES documents(id) ON DELETE SET NULL,
  erstellt_von text,
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  geaendert_at timestamptz,
  erledigt_at timestamptz,
  erledigt_von text,
  CONSTRAINT openbuch_aufgaben_ein_beleg CHECK (num_nonnulls(quote_id, order_confirmation_id, delivery_note_id, invoice_id, document_id) <= 1)
);
CREATE INDEX openbuch_aufgaben_offen ON openbuch_aufgaben (faellig_am) WHERE erledigt_at IS NULL;
CREATE INDEX openbuch_aufgaben_kontakt ON openbuch_aufgaben (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX openbuch_aufgaben_erinnern ON openbuch_aufgaben (erinnern_at) WHERE erledigt_at IS NULL AND erinnern_at IS NOT NULL;

-- Vorschlag „Angebot nachfassen“, den jemand nicht will; `id` ist die des Angebots
CREATE TABLE openbuch_aufgaben_verworfen (
  id uuid PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
  verworfen_at timestamptz NOT NULL DEFAULT now()
);

-- Interne Kommentare zu Belegen, Unterlagen und Aufgaben. Fragen an die Steuerberatung sind Rückfragen, keine Kommentare
CREATE TABLE openbuch_kommentare (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid REFERENCES quotes(id) ON DELETE CASCADE,
  order_confirmation_id uuid REFERENCES order_confirmations(id) ON DELETE CASCADE,
  delivery_note_id uuid REFERENCES delivery_notes(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES invoices(id) ON DELETE CASCADE,
  document_id uuid REFERENCES documents(id) ON DELETE CASCADE,
  contact_file_id uuid REFERENCES contact_files(id) ON DELETE CASCADE,
  aufgabe_id uuid REFERENCES openbuch_aufgaben(id) ON DELETE CASCADE,
  text text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 5000),
  erstellt_von text,
  erstellt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  geaendert_at timestamptz,
  CONSTRAINT openbuch_kommentare_ein_bezug
    CHECK (num_nonnulls(quote_id, order_confirmation_id, delivery_note_id, invoice_id, document_id, contact_file_id, aufgabe_id) = 1)
);
CREATE INDEX openbuch_kommentare_quote ON openbuch_kommentare (quote_id) WHERE quote_id IS NOT NULL;
CREATE INDEX openbuch_kommentare_order_confirmation ON openbuch_kommentare (order_confirmation_id) WHERE order_confirmation_id IS NOT NULL;
CREATE INDEX openbuch_kommentare_delivery_note ON openbuch_kommentare (delivery_note_id) WHERE delivery_note_id IS NOT NULL;
CREATE INDEX openbuch_kommentare_invoice ON openbuch_kommentare (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX openbuch_kommentare_document ON openbuch_kommentare (document_id) WHERE document_id IS NOT NULL;
CREATE INDEX openbuch_kommentare_contact_file ON openbuch_kommentare (contact_file_id) WHERE contact_file_id IS NOT NULL;
CREATE INDEX openbuch_kommentare_aufgabe ON openbuch_kommentare (aufgabe_id) WHERE aufgabe_id IS NOT NULL;

-- Tags an allem, was in der Zeitleiste steht; dieselbe Liste wie an den Kontakten (contact_tags)
CREATE TABLE openbuch_tag_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tag_id uuid NOT NULL REFERENCES tags(id),
  note_id uuid REFERENCES contact_notes(id) ON DELETE CASCADE,
  contact_file_id uuid REFERENCES contact_files(id) ON DELETE CASCADE,
  aufgabe_id uuid REFERENCES openbuch_aufgaben(id) ON DELETE CASCADE,
  quote_id uuid REFERENCES quotes(id) ON DELETE CASCADE,
  order_confirmation_id uuid REFERENCES order_confirmations(id) ON DELETE CASCADE,
  delivery_note_id uuid REFERENCES delivery_notes(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES invoices(id) ON DELETE CASCADE,
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_tag_links_ein_objekt
    CHECK (num_nonnulls(note_id, contact_file_id, aufgabe_id, quote_id, order_confirmation_id, delivery_note_id, invoice_id) = 1),
  UNIQUE (note_id, tag_id),
  UNIQUE (contact_file_id, tag_id),
  UNIQUE (aufgabe_id, tag_id),
  UNIQUE (quote_id, tag_id),
  UNIQUE (order_confirmation_id, tag_id),
  UNIQUE (delivery_note_id, tag_id),
  UNIQUE (invoice_id, tag_id)
);
CREATE INDEX openbuch_tag_links_tag ON openbuch_tag_links (tag_id);

CREATE TRIGGER openbuch_aufgaben_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_aufgaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_aufgaben_no_truncate BEFORE TRUNCATE ON openbuch_aufgaben
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_aufgaben_verworfen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_aufgaben_verworfen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_aufgaben_verworfen_no_truncate BEFORE TRUNCATE ON openbuch_aufgaben_verworfen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_kommentare_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kommentare
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kommentare_no_truncate BEFORE TRUNCATE ON openbuch_kommentare
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_tag_links_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_tag_links
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_tag_links_no_truncate BEFORE TRUNCATE ON openbuch_tag_links
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
