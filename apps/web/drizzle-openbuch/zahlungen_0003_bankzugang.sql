-- Zugang zur Bank: PIN nicht speichern, eigener Zugang je Person, Stand bei der Bank, elektronische Kontoauszüge

-- Ohne gespeicherte PIN ruft der Hintergrund nicht ab; die Person tippt sie bei jedem Abruf ein
ALTER TABLE fints_connections ADD COLUMN openbuch_pin_stored boolean NOT NULL DEFAULT true;

-- Eigener Zugang einer Person zu den Konten einer Verbindung; ciphertext hält nur Bankdaten, nie die PIN
CREATE TABLE openbuch_fints_zugaenge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES fints_connections(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  login text NOT NULL CHECK (btrim(login) <> ''),
  customer_id text,
  ciphertext bytea NOT NULL,
  tan_method integer,
  tan_medium text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, user_id)
);
CREATE TRIGGER openbuch_fints_zugaenge_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_fints_zugaenge
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_fints_zugaenge_no_truncate BEFORE TRUNCATE ON openbuch_fints_zugaenge
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Stand, den die Bank zuletzt genannt hat; nur zur Anzeige, wie die vorgemerkten Umsätze ohne Audit-Log
CREATE TABLE openbuch_kontostaende (
  bank_account_id uuid PRIMARY KEY REFERENCES bank_accounts(id) ON DELETE CASCADE,
  gebucht bigint,
  vorgemerkt bigint,
  kreditlinie bigint,
  verfuegbar bigint,
  tag date NOT NULL,
  abgerufen_am timestamptz NOT NULL DEFAULT now()
);

-- Elektronische Kontoauszüge (HKEKA): ob das Konto sie anbietet und ob OpenBuch sie holt
CREATE TABLE openbuch_auszugabrufe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_account_id uuid NOT NULL UNIQUE REFERENCES bank_accounts(id) ON DELETE CASCADE,
  aktiv boolean NOT NULL DEFAULT false,
  versuch_am date,
  meldung text NOT NULL DEFAULT ''
);
CREATE TRIGGER openbuch_auszugabrufe_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_auszugabrufe
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_auszugabrufe_no_truncate BEFORE TRUNCATE ON openbuch_auszugabrufe
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
