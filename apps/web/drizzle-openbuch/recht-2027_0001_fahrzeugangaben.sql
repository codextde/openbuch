-- Angaben zum Firmenwagen für die Lohnsteuer-Prüfung (Digitale LohnSchnittstelle, Teil Fahrtenbuch; § 4 Abs. 2a LStDV): was in der
-- Zulassung steht und wer ihn wann fährt. id ist die des Fahrzeugs im Fahrtenbuch.
CREATE TABLE openbuch_fahrzeugangaben (
  id uuid PRIMARY KEY REFERENCES vehicles (id) ON DELETE CASCADE,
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

-- Je Zeitraum ein Fahrer: Ein Wechsel ist eine neue Zeile, die Fahrten früherer Jahre bleiben bei ihrem Fahrer. Dass sich Zeiträume nicht
-- überschneiden, prüft die Anwendung unter der Sperre des Fahrzeugs.
CREATE TABLE openbuch_fahrzeugfahrer (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
  fahrer_id uuid NOT NULL REFERENCES employees (id),
  von date NOT NULL,
  bis date CHECK (bis >= von),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vehicle_id, von)
);
CREATE INDEX openbuch_fahrzeugfahrer_fahrer ON openbuch_fahrzeugfahrer (fahrer_id);
CREATE TRIGGER openbuch_fahrzeugfahrer_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_fahrzeugfahrer
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_fahrzeugfahrer_no_truncate BEFORE TRUNCATE ON openbuch_fahrzeugfahrer
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
