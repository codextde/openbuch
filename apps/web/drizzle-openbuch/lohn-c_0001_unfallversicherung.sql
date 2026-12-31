-- Gefahrtarifstellen aus dem Bescheid der Berufsgenossenschaft, Aufteilung jeder Person darauf und aufgezeichnete Arbeitsstunden
-- für Lohnnachweis und UV-Jahresmeldung (docs/lohn-unfallversicherung.md)
CREATE TABLE openbuch_uv_tarifstellen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nummer text NOT NULL CHECK (nummer <> ''),
  name text NOT NULL DEFAULT '',
  -- Kalenderjahre, für die sie gilt
  ab_jahr integer NOT NULL CHECK (ab_jahr BETWEEN 2000 AND 2100),
  bis_jahr integer CHECK (bis_jahr >= ab_jahr),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Bisher stand eine Tarifstelle für alle unter Einstellungen › Lohn
INSERT INTO openbuch_uv_tarifstellen (nummer, ab_jahr)
SELECT btrim(werte ->> 'uvTarifstelle'), 2020 FROM openbuch_einstellungen WHERE bereich = 'lohn' AND btrim(coalesce(werte ->> 'uvTarifstelle', '')) <> '';

CREATE TABLE openbuch_uv_zuordnungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  -- Erster Tag des Monats, ab dem sie gilt
  ab date NOT NULL CHECK (extract(day FROM ab) = 1),
  -- [{"tarifstelle": <id>, "anteil": <Hundertstelprozent>}], zusammen 10000
  anteile jsonb NOT NULL CHECK (jsonb_typeof(anteile) = 'array' AND jsonb_array_length(anteile) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, ab)
);

CREATE TABLE openbuch_uv_stunden (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  jahr integer NOT NULL CHECK (jahr BETWEEN 2000 AND 2100),
  -- Geleistete Stunden der hier abgerechneten Monate in Hundertsteln
  stunden integer NOT NULL CHECK (stunden >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, jahr)
);

CREATE TRIGGER openbuch_uv_tarifstellen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_uv_tarifstellen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_uv_tarifstellen_no_truncate BEFORE TRUNCATE ON openbuch_uv_tarifstellen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_uv_zuordnungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_uv_zuordnungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_uv_zuordnungen_no_truncate BEFORE TRUNCATE ON openbuch_uv_zuordnungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_uv_stunden_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_uv_stunden
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_uv_stunden_no_truncate BEFORE TRUNCATE ON openbuch_uv_stunden
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
