-- Wohnsitz im Ausland und Bescheinigungen zum Lohnsteuerabzug: Freistellung nach DBA oder Auslandstätigkeitserlass, Grenzgänger aus
-- der Schweiz (docs/lohn-ausland.md)
CREATE TABLE openbuch_lohn_ausland (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('wohnsitz', 'schweiz', 'dba', 'ate')),
  -- Wohnsitzstaat, ISO 3166-1
  staat text NOT NULL CHECK (staat ~ '^[A-Z]{2}$'),
  grenzgaenger boolean NOT NULL DEFAULT false,
  von date NOT NULL,
  -- Letzter Tag der Bescheinigung; ohne Ende nur der Wohnsitz
  bis date,
  finanzamt text NOT NULL DEFAULT '',
  ausgestellt date,
  -- Nur Schweiz: Tage ohne Rückkehr aus beruflichen Gründen und vereinbarte Arbeitstage je Woche (Art. 15a Abs. 2 DBA Schweiz)
  nichtrueckkehrtage integer NOT NULL DEFAULT 0 CHECK (nichtrueckkehrtage BETWEEN 0 AND 366),
  tage_je_woche integer NOT NULL DEFAULT 5 CHECK (tage_je_woche BETWEEN 1 AND 6),
  notiz text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (bis IS NULL OR bis >= von),
  CHECK (art = 'wohnsitz' OR bis IS NOT NULL),
  CHECK (art <> 'schweiz' OR staat = 'CH')
);
CREATE INDEX openbuch_lohn_ausland_person ON openbuch_lohn_ausland (employee_id, von);

CREATE TRIGGER openbuch_lohn_ausland_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lohn_ausland
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohn_ausland_no_truncate BEFORE TRUNCATE ON openbuch_lohn_ausland
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
