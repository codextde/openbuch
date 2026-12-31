-- Fahrten mit dem Dienstwagen je Person und Monat: die Tage mit einem Weg zur Arbeit für die Einzelbewertung mit 0,002 % und die
-- Kilometer nach dem Fahrtenbuch (docs/lohn-dienstwagen.md). Kein Eintrag heißt: noch nicht gemeldet.
CREATE TABLE openbuch_dienstwagen_fahrten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  monat date NOT NULL CHECK (extract(day FROM monat) = 1),
  tage integer[] NOT NULL DEFAULT '{}' CHECK (cardinality(tage) <= 31 AND 1 <= ALL (tage) AND 31 >= ALL (tage)),
  km_privat integer NOT NULL DEFAULT 0 CHECK (km_privat >= 0),
  km_wege integer NOT NULL DEFAULT 0 CHECK (km_wege >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, monat)
);

CREATE TRIGGER openbuch_dienstwagen_fahrten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_dienstwagen_fahrten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_dienstwagen_fahrten_no_truncate BEFORE TRUNCATE ON openbuch_dienstwagen_fahrten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
