-- Qonto mit dem eigenen API-Schlüssel: Belegdateien in den Posteingang der Belege, Umsätze ins Konto. Der Schlüssel liegt
-- verschlüsselt in ciphertext. Höchstens eine Verbindung: Eine Firma hat eine Organisation bei Qonto.
CREATE TABLE openbuch_qonto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  einzige boolean NOT NULL DEFAULT true UNIQUE CHECK (einzige),
  organisation text NOT NULL,
  ciphertext bytea NOT NULL,
  -- Belegdateien ab diesem Tag, Umsätze ab diesem Tag beim ersten Abruf
  ab date NOT NULL,
  belege boolean NOT NULL DEFAULT true,
  rhythmus text NOT NULL DEFAULT 'stuendlich' CHECK (rhythmus IN ('stuendlich', 'taeglich')),
  -- je Konto bei Qonto: uid, iban, name, bankAccountId, umsaetze (ruft OpenBuch die Umsätze hier ab), syncedTo
  konten jsonb NOT NULL DEFAULT '[]',
  last_sync_at timestamptz,
  last_ok_at timestamptz,
  last_error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_qonto_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_qonto
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_qonto_no_truncate BEFORE TRUNCATE ON openbuch_qonto
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Schon geholte Dateien: Eine gelöschte kommt nicht wieder, auch nicht nach Trennen und neu Verbinden
CREATE TABLE openbuch_qonto_belege (
  datei_id text PRIMARY KEY,
  umsatz_id text NOT NULL,
  name text NOT NULL,
  document_id uuid REFERENCES documents (id) ON DELETE SET NULL,
  -- warum die Datei kein Beleg wurde, etwa ein Format, das OpenBuch nicht annimmt
  hinweis text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_qonto_belege_beleg ON openbuch_qonto_belege (document_id);
CREATE TRIGGER openbuch_qonto_belege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_qonto_belege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_qonto_belege_no_truncate BEFORE TRUNCATE ON openbuch_qonto_belege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
