-- Rückfragen zwischen Firma und Steuerberatung, zu einem Beleg, einem Umsatz, einer Rechnung oder allgemein
CREATE TABLE openbuch_rueckfragen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seite text NOT NULL CHECK (seite IN ('firma', 'kanzlei')),
  document_id uuid REFERENCES documents(id) ON DELETE SET NULL,
  transaction_id uuid REFERENCES bank_transactions(id) ON DELETE SET NULL,
  invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
  bezug text NOT NULL DEFAULT '' CHECK (length(bezug) <= 300),
  erstellt_von text REFERENCES "user"(id) ON DELETE SET NULL,
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  erledigt_at timestamptz,
  CONSTRAINT openbuch_rueckfragen_ein_bezug CHECK (num_nonnulls(document_id, transaction_id, invoice_id) <= 1)
);
CREATE INDEX openbuch_rueckfragen_beleg ON openbuch_rueckfragen (document_id) WHERE document_id IS NOT NULL;
CREATE INDEX openbuch_rueckfragen_umsatz ON openbuch_rueckfragen (transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX openbuch_rueckfragen_rechnung ON openbuch_rueckfragen (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX openbuch_rueckfragen_offen ON openbuch_rueckfragen (erstellt_at) WHERE erledigt_at IS NULL;

CREATE TABLE openbuch_rueckfrage_nachrichten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rueckfrage_id uuid NOT NULL REFERENCES openbuch_rueckfragen(id),
  seite text NOT NULL CHECK (seite IN ('firma', 'kanzlei')),
  -- Kennung und Name bleiben stehen, wenn der Zugang entfernt ist
  von text NOT NULL,
  name text NOT NULL,
  text text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 2000),
  erstellt_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX openbuch_rueckfrage_nachrichten_faden ON openbuch_rueckfrage_nachrichten (rueckfrage_id, erstellt_at);

-- Kontaktdaten der Kanzlei, Art der Zusammenarbeit und ihre Empfehlung für den Export; eine Zeile
CREATE TABLE openbuch_kanzlei (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  zusammenarbeit text NOT NULL DEFAULT 'offen' CHECK (zusammenarbeit IN ('offen', 'openbuch', 'datev', 'belege', 'keine')),
  kanzlei text NOT NULL DEFAULT '',
  ansprechpartner text NOT NULL DEFAULT '',
  strasse text NOT NULL DEFAULT '',
  plz text NOT NULL DEFAULT '',
  ort text NOT NULL DEFAULT '',
  telefon text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  website text NOT NULL DEFAULT '',
  empfehlung text CHECK (empfehlung IN ('datev', 'jahresarchiv', 'saldenliste')),
  empfehlung_zeitraum text CHECK (empfehlung_zeitraum IN ('monat', 'quartal', 'jahr')),
  empfehlung_steuer text CHECK (empfehlung_steuer IN ('getrennt', 'schluessel')),
  empfehlung_notiz text NOT NULL DEFAULT '' CHECK (length(empfehlung_notiz) <= 500),
  empfehlung_at timestamptz
);

-- E-Mails zu neuen Fragen und Dateien: je Person abschaltbar und höchstens eine je Stunde
CREATE TABLE openbuch_austausch_mails (
  id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  an boolean NOT NULL DEFAULT true,
  ausstehend boolean NOT NULL DEFAULT false,
  zuletzt_at timestamptz
);

CREATE TRIGGER openbuch_rueckfragen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_rueckfragen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_rueckfragen_truncate BEFORE TRUNCATE ON openbuch_rueckfragen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_rueckfrage_nachrichten_append_only BEFORE UPDATE OR DELETE ON openbuch_rueckfrage_nachrichten
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_rueckfrage_nachrichten_audit AFTER INSERT ON openbuch_rueckfrage_nachrichten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_rueckfrage_nachrichten_truncate BEFORE TRUNCATE ON openbuch_rueckfrage_nachrichten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_kanzlei_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kanzlei
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kanzlei_truncate BEFORE TRUNCATE ON openbuch_kanzlei
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
