-- Wiederkehrende Einnahmen ohne eigene Rechnung, etwa Miete. Jeder Termin wird eine Einnahme, wie von Hand erfasst
CREATE TABLE openbuch_dauereinnahmen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kontakt_id uuid REFERENCES contacts (id),
  angaben jsonb NOT NULL,
  recurrence text NOT NULL CHECK (recurrence IN ('P1W', 'P2W', 'P4W', 'P1M', 'P2M', 'P3M', 'P6M', 'P1Y')),
  anchor_day smallint NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
  next_date date NOT NULL,
  end_date date,
  status text NOT NULL DEFAULT 'aktiv' CHECK (status IN ('aktiv', 'pausiert', 'beendet')),
  last_error text,
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  geaendert_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_dauereinnahmen_kontakt ON openbuch_dauereinnahmen (kontakt_id);
CREATE TRIGGER openbuch_dauereinnahmen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_dauereinnahmen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_dauereinnahmen_no_truncate BEFORE TRUNCATE ON openbuch_dauereinnahmen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Je Vorlage und Periode höchstens eine Einnahme. Die Zeile entsteht in derselben Transaktion wie die Buchung
CREATE TABLE openbuch_dauereinnahme_termine (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dauereinnahme_id uuid NOT NULL REFERENCES openbuch_dauereinnahmen (id),
  periode date NOT NULL,
  invoice_id uuid NOT NULL REFERENCES invoices (id),
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dauereinnahme_id, periode)
);
CREATE TRIGGER openbuch_dauereinnahme_termine_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_dauereinnahme_termine
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_dauereinnahme_termine_no_truncate BEFORE TRUNCATE ON openbuch_dauereinnahme_termine
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
