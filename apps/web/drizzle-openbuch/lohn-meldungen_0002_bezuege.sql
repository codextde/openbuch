-- Bezüge und Abzüge neben dem Grundlohn, eigene Lohnarten und Vorträge aus einem anderen Programm (docs/lohn-bezuege.md)

CREATE TABLE openbuch_lohnarten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  basis text NOT NULL,
  -- Anteil des Stundenlohns in Prozent, wenn Stunden eingegeben werden
  stunden_prozent integer CHECK (stunden_prozent BETWEEN 1 AND 300),
  -- Rechtsgrundlage einer steuerfreien Lohnart
  grundlage text NOT NULL DEFAULT '',
  archiviert boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (basis <> 'frei' OR btrim(grundlage) <> '')
);

-- lohnart: Schlüssel aus lohnarten.ts oder die id aus openbuch_lohnarten; menge in Hundertstelstunden, satz und betrag in Cent
CREATE TABLE openbuch_lohnangaben (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  lohnart text NOT NULL,
  bezeichnung text NOT NULL DEFAULT '',
  von date NOT NULL CHECK (extract(day FROM von) = 1),
  bis date CHECK (extract(day FROM bis) = 1 AND bis >= von),
  intervall text NOT NULL CHECK (intervall IN ('einmal', 'monatlich', 'vierteljaehrlich', 'halbjaehrlich', 'jaehrlich')),
  menge bigint CHECK (menge > 0),
  satz bigint CHECK (satz > 0),
  betrag bigint CHECK (betrag > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (menge IS NOT NULL OR betrag IS NOT NULL),
  CHECK (intervall <> 'einmal' OR bis = von)
);
CREATE INDEX openbuch_lohnangaben_employee ON openbuch_lohnangaben (employee_id, von);

-- Werte des Jahres, die OpenBuch nicht selbst gerechnet hat: aus dem bisherigen Programm oder von einem früheren Arbeitgeber
CREATE TABLE openbuch_lohn_vortraege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  jahr integer NOT NULL CHECK (jahr BETWEEN 2000 AND 2100),
  art text NOT NULL CHECK (art IN ('system', 'vorarbeitgeber')),
  -- Letzter Monat, den das andere Programm abgerechnet hat
  bis_monat integer CHECK (bis_monat BETWEEN 1 AND 12),
  -- Eine Bescheinigung mit den Werten hier oder zwei getrennte
  bescheinigung text NOT NULL DEFAULT 'gemeinsam' CHECK (bescheinigung IN ('gemeinsam', 'getrennt')),
  werte jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, jahr, art),
  CHECK ((art = 'system') = (bis_monat IS NOT NULL))
);

CREATE TRIGGER openbuch_lohnarten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lohnarten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohnarten_no_truncate BEFORE TRUNCATE ON openbuch_lohnarten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_lohnangaben_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lohnangaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohnangaben_no_truncate BEFORE TRUNCATE ON openbuch_lohnangaben
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_lohn_vortraege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_lohn_vortraege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_lohn_vortraege_no_truncate BEFORE TRUNCATE ON openbuch_lohn_vortraege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Einmalzahlungen standen bisher nur in der Abrechnung; nach den Triggern, damit das Protokoll die übernommenen Zeilen kennt
SELECT set_config('haben.actor', 'system:migration', true);
INSERT INTO openbuch_lohnangaben (employee_id, lohnart, bezeichnung, von, bis, intervall, betrag)
SELECT p.employee_id, 'praemie', b ->> 'bezeichnung', make_date(p.year, p.month, 1), make_date(p.year, p.month, 1), 'einmal', (b ->> 'betrag')::bigint
FROM payslips p CROSS JOIN LATERAL jsonb_array_elements(p.bestandteile) b
WHERE b ->> 'laufend' = 'false' AND (b ->> 'betrag')::bigint > 0
  AND NOT EXISTS (SELECT FROM payslip_cancellations c WHERE c.payslip_id = p.id);
INSERT INTO openbuch_lohn_vortraege (employee_id, jahr, art, werte)
SELECT DISTINCT ON (p.employee_id, p.year) p.employee_id, p.year, 'vorarbeitgeber', jsonb_build_object('arbeitslohn', (b ->> 'vorarbeitgeber')::bigint)
FROM payslips p CROSS JOIN LATERAL jsonb_array_elements(p.bestandteile) b
WHERE b ? 'vorarbeitgeber' AND NOT EXISTS (SELECT FROM payslip_cancellations c WHERE c.payslip_id = p.id)
ORDER BY p.employee_id, p.year, p.month DESC;
