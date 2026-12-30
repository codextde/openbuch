-- Abwesenheiten und Urlaubskonto (docs/lohn-abwesenheiten.md). Eine Diagnose gehört nicht hierher; für die sechs Wochen
-- Lohnfortzahlung reicht, ob es dieselbe Krankheit ist (folgt_auf).
CREATE TABLE openbuch_abwesenheiten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('urlaub', 'krank', 'krank_ohne_lohn', 'kind_krank', 'mutterschutz', 'beschaeftigungsverbot', 'elternzeit', 'sonderurlaub', 'unbezahlt')),
  von date NOT NULL,
  bis date CHECK (bis >= von),
  halb_erster boolean NOT NULL DEFAULT false,
  halb_letzter boolean NOT NULL DEFAULT false,
  -- Erster Tag laut Attest oder elektronischer Meldung
  bescheinigung_ab date,
  folgt_auf uuid REFERENCES openbuch_abwesenheiten (id) ON DELETE SET NULL,
  -- Elternzeit mit Teilzeit im Betrieb
  arbeitet boolean NOT NULL DEFAULT false,
  notiz text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (art IN ('urlaub', 'sonderurlaub') OR NOT (halb_erster OR halb_letzter)),
  CHECK (bis IS NOT NULL OR art NOT IN ('urlaub', 'sonderurlaub')),
  CHECK (folgt_auf IS NULL OR (art = 'krank' AND folgt_auf <> id))
);
CREATE INDEX openbuch_abwesenheiten_employee ON openbuch_abwesenheiten (employee_id, von);

-- Tage in Zehnteln: Resturlaub zu Beginn des Jahres, Korrektur, Auszahlung beim Austritt; hinweis: die Firma hat vor dem
-- Verfall gewarnt (BAG 9 AZR 423/16)
CREATE TABLE openbuch_urlaub_buchungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  jahr smallint NOT NULL,
  art text NOT NULL CHECK (art IN ('anfangsbestand', 'korrektur', 'hinweis', 'auszahlung')),
  tage integer NOT NULL CHECK (tage BETWEEN -3650 AND 3650),
  datum date NOT NULL,
  notiz text NOT NULL DEFAULT '',
  -- Bezug, mit dem die Auszahlung abgerechnet wird; fällt er weg, ist auch nichts ausgezahlt
  lohnangabe_id uuid UNIQUE REFERENCES openbuch_lohnangaben (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((art = 'auszahlung') = (lohnangabe_id IS NOT NULL)),
  CHECK ((art = 'hinweis') = (tage = 0))
);
CREATE UNIQUE INDEX openbuch_urlaub_buchungen_einmal ON openbuch_urlaub_buchungen (employee_id, jahr, art) WHERE art IN ('anfangsbestand', 'hinweis');
CREATE INDEX openbuch_urlaub_buchungen_employee ON openbuch_urlaub_buchungen (employee_id, jahr);

-- Zeiten ohne Lohn aus einer Abwesenheit trägt OpenBuch selbst als Anlass ein
ALTER TABLE openbuch_sv_anlaesse ADD COLUMN abwesenheit_id uuid REFERENCES openbuch_abwesenheiten (id) ON DELETE CASCADE;
CREATE INDEX openbuch_sv_anlaesse_abwesenheit ON openbuch_sv_anlaesse (abwesenheit_id);

CREATE TRIGGER openbuch_abwesenheiten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_abwesenheiten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_abwesenheiten_no_truncate BEFORE TRUNCATE ON openbuch_abwesenheiten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_urlaub_buchungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_urlaub_buchungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_urlaub_buchungen_no_truncate BEFORE TRUNCATE ON openbuch_urlaub_buchungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
