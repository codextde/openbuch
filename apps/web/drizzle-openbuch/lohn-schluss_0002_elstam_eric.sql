-- ELStAM über ERiC (docs/lohn-elstam.md): jede An- oder Abmeldung, die an ERiC ging, mit ihrem Protokoll. Vermerkt in openbuch_elstam
-- ist sie erst, wenn die Bestätigungsliste mit ihrem Transferticket da ist
CREATE TABLE openbuch_elstam_sendungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees (id),
  art text NOT NULL CHECK (art IN ('anmeldung', 'abmeldung')),
  datum date NOT NULL,
  -- Referenzdatum der Anmeldung oder letzter Tag der Beschäftigung
  gueltig_ab date NOT NULL,
  angaben jsonb NOT NULL,
  kind text NOT NULL CHECK (kind IN ('validate', 'test', 'send')),
  ok boolean NOT NULL,
  code integer NOT NULL,
  message text NOT NULL,
  transfer_ticket text,
  request_xml text NOT NULL,
  response_xml text NOT NULL,
  server_response_xml text NOT NULL,
  protocol_pdf bytea,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_elstam_sendungen_employee ON openbuch_elstam_sendungen (employee_id, created_at);
CREATE INDEX openbuch_elstam_sendungen_ticket ON openbuch_elstam_sendungen (transfer_ticket);

-- Abgeholte Listen der ELStAM: Bestätigungen, Monats- und Bruttolisten. fehler: warum sich eine Liste nicht lesen ließ
CREATE TABLE openbuch_elstam_listen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bereitstellung_id text NOT NULL UNIQUE,
  test boolean NOT NULL,
  art text NOT NULL,
  laufende_nummer text NOT NULL,
  anzahl_teillisten integer NOT NULL,
  transfer_ticket text NOT NULL,
  hinweise jsonb NOT NULL,
  -- Steuer-IDs, zu denen es hier niemanden gibt
  unbekannt text[] NOT NULL DEFAULT '{}',
  fehler text,
  xml text NOT NULL,
  datum date NOT NULL,
  bestaetigt_am timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Was eine Liste zu einer Person sagt; offen, bis die Merkmale übernommen oder die Hinweise gelesen sind
CREATE TABLE openbuch_elstam_ergebnisse (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  liste_id uuid NOT NULL REFERENCES openbuch_elstam_listen (id),
  employee_id uuid NOT NULL REFERENCES employees (id),
  inhalt jsonb NOT NULL,
  erledigt_am timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (liste_id, employee_id)
);
CREATE INDEX openbuch_elstam_ergebnisse_employee ON openbuch_elstam_ergebnisse (employee_id);

CREATE TRIGGER openbuch_elstam_sendungen_append_only BEFORE UPDATE OR DELETE ON openbuch_elstam_sendungen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_elstam_sendungen_audit AFTER INSERT ON openbuch_elstam_sendungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_elstam_sendungen_no_truncate BEFORE TRUNCATE ON openbuch_elstam_sendungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_elstam_listen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_elstam_listen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_elstam_listen_no_truncate BEFORE TRUNCATE ON openbuch_elstam_listen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_elstam_ergebnisse_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_elstam_ergebnisse
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_elstam_ergebnisse_no_truncate BEFORE TRUNCATE ON openbuch_elstam_ergebnisse
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

DO $do$
BEGIN
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION haben_audited_append_only_tables() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L',
    format('SELECT %L::text[]', haben_audited_append_only_tables() || ARRAY['openbuch_elstam_sendungen'])
  );
END
$do$;
