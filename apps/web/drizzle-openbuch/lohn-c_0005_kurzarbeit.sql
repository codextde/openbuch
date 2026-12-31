-- Kurzarbeit im Betrieb oder einer Abteilung, Ausfall je Person und Monat und gestellte Anträge (docs/lohn-kurzarbeit.md)
CREATE TABLE openbuch_kurzarbeit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Leer: der ganze Betrieb
  abteilung text NOT NULL DEFAULT '',
  -- Beschäftigte der Abteilung ohne Auszubildende; ohne Angabe zählt der ganze Betrieb
  beschaeftigte integer CHECK (beschaeftigte > 0),
  grundlage text NOT NULL CHECK (grundlage IN ('tarif', 'betrieb', 'einzeln')),
  -- Erster Monat mit Kurzarbeit und der letzte, wenn er feststeht
  von date NOT NULL CHECK (extract(day FROM von) = 1),
  bis date,
  angezeigt_am date,
  bescheid_am date,
  kug_nummer text NOT NULL DEFAULT '' CHECK (kug_nummer ~ '^(K[0-9]{8})?$'),
  ausfall_nummer text NOT NULL DEFAULT '',
  notiz text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (bis IS NULL OR bis >= von)
);
CREATE UNIQUE INDEX openbuch_kurzarbeit_abteilung ON openbuch_kurzarbeit (lower(abteilung), von);

-- Stunden in Hundertsteln, Beträge in Cent
CREATE TABLE openbuch_kurzarbeit_monate (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kurzarbeit_id uuid NOT NULL REFERENCES openbuch_kurzarbeit (id),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  monat date NOT NULL CHECK (extract(day FROM monat) = 1),
  soll_stunden integer NOT NULL CHECK (soll_stunden > 0),
  ausfall integer NOT NULL CHECK (ausfall >= 0),
  -- Ausfall mit Krankengeld in Höhe des Kurzarbeitergeldes (§ 47b Abs. 4 SGB V)
  krank integer NOT NULL DEFAULT 0 CHECK (krank >= 0),
  -- Abweichendes Soll-Entgelt (§ 106 Abs. 4 SGB III)
  soll integer CHECK (soll > 0),
  -- Was außer dem gezahlten Lohn zum Ist-Entgelt zählt (§ 106 Abs. 2 und 3 SGB III)
  ist_zusatz integer NOT NULL DEFAULT 0 CHECK (ist_zusatz >= 0),
  -- Leistungssatz 1 durch eine Bescheinigung der Agentur, ohne Kinderfreibetrag in den ELStAM
  erhoeht boolean NOT NULL DEFAULT false,
  ohne_steuer boolean NOT NULL DEFAULT false,
  vermerk text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, monat),
  CHECK (ausfall + krank > 0),
  CHECK (ausfall + krank <= soll_stunden)
);
CREATE INDEX openbuch_kurzarbeit_monate_zeitraum ON openbuch_kurzarbeit_monate (kurzarbeit_id, monat);

-- Gestellte Anträge; `werte` hält fest, was je Person beantragt ist, damit ein Korrekturantrag die Änderungen kennzeichnet
CREATE TABLE openbuch_kurzarbeit_antraege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kurzarbeit_id uuid NOT NULL REFERENCES openbuch_kurzarbeit (id),
  monat date NOT NULL CHECK (extract(day FROM monat) = 1),
  gestellt_am date NOT NULL,
  betrag integer NOT NULL CHECK (betrag >= 0),
  werte jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_kurzarbeit_antraege_monat ON openbuch_kurzarbeit_antraege (kurzarbeit_id, monat);

CREATE TRIGGER openbuch_kurzarbeit_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kurzarbeit
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kurzarbeit_no_truncate BEFORE TRUNCATE ON openbuch_kurzarbeit
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_kurzarbeit_monate_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kurzarbeit_monate
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kurzarbeit_monate_no_truncate BEFORE TRUNCATE ON openbuch_kurzarbeit_monate
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_kurzarbeit_antraege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kurzarbeit_antraege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kurzarbeit_antraege_no_truncate BEFORE TRUNCATE ON openbuch_kurzarbeit_antraege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
