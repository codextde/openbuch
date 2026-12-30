-- Angaben zum Firmenwagen für die Lohnsteuer-Prüfung (Digitale LohnSchnittstelle, Teil Fahrtenbuch; § 4 Abs. 2a LStDV): Wer ihn fährt und
-- was in der Zulassung steht. id ist die des Fahrzeugs im Fahrtenbuch.
CREATE TABLE openbuch_fahrzeugangaben (
  id uuid PRIMARY KEY REFERENCES vehicles (id) ON DELETE CASCADE,
  fahrer_id uuid REFERENCES employees (id) ON DELETE SET NULL,
  fin text NOT NULL CHECK (fin ~ '^[A-Z0-9]{5,17}$'),
  fahrzeugart text NOT NULL DEFAULT '',
  kraftstoffcode text NOT NULL DEFAULT '' CHECK (kraftstoffcode ~ '^[0-9]{0,4}$'),
  erstzulassung date,
  besitz_ab date,
  anschaffung text NOT NULL DEFAULT 'sonstiges' CHECK (anschaffung IN ('sonstiges', 'kauf', 'leasing', 'miete')),
  listenpreis bigint CHECK (listenpreis > 0),
  akku text NOT NULL DEFAULT '',
  reichweite integer CHECK (reichweite >= 0),
  co2 integer CHECK (co2 >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_fahrzeugangaben_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_fahrzeugangaben
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_fahrzeugangaben_no_truncate BEFORE TRUNCATE ON openbuch_fahrzeugangaben
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
