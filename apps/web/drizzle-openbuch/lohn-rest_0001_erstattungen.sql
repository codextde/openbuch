-- Angaben zu einzelnen Arten der Abwesenheit: Termin und Geburt, Grund eines Beschäftigungsverbots, krankes Kind, Teilzeit in
-- der Elternzeit (docs/lohn-abwesenheiten.md)
ALTER TABLE openbuch_abwesenheiten ADD COLUMN angaben jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Anträge auf Erstattung nach dem AAG (U1 bei Krankheit, U2 bei Mutterschaft), die jemand im SV-Meldeportal gestellt hat, je
-- Abwesenheit und Monat (docs/lohn-erstattung.md). Mit dem Vermerk steht die Forderung in der Buchhaltung.
CREATE TABLE openbuch_erstattungsantraege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id),
  abwesenheit_id uuid NOT NULL REFERENCES openbuch_abwesenheiten (id),
  umlage text NOT NULL CHECK (umlage IN ('u1', 'u2')),
  -- Erster Tag des Monats, dessen Abrechnung den Lohn enthält
  monat date NOT NULL CHECK (extract(day FROM monat) = 1),
  von date NOT NULL,
  bis date NOT NULL CHECK (bis >= von),
  kasse text NOT NULL,
  kasse_betriebsnummer text NOT NULL,
  -- Lohn, Arbeitgeberanteile und Satz, mit denen der Betrag gerechnet ist
  rechnung jsonb NOT NULL,
  betrag integer NOT NULL CHECK (betrag > 0),
  -- Gutschrift: Die Kasse verrechnet mit den Beiträgen, statt zu überweisen
  gutschrift boolean NOT NULL DEFAULT false,
  beantragt_am date NOT NULL,
  verrechnet_am date,
  zurueckgenommen_am date,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX openbuch_erstattungsantraege_einmal ON openbuch_erstattungsantraege (abwesenheit_id, monat) WHERE zurueckgenommen_am IS NULL;
CREATE INDEX openbuch_erstattungsantraege_employee ON openbuch_erstattungsantraege (employee_id);

CREATE TRIGGER openbuch_erstattungsantraege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_erstattungsantraege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_erstattungsantraege_no_truncate BEFORE TRUNCATE ON openbuch_erstattungsantraege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
