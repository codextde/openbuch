-- Mit Google oder Microsoft verbundenes Postfach, je Anbieter (id) eine Zeile: der eigene Client des Betreibers und, solange verbunden,
-- das Postfach. Clientschlüssel, Refresh-Token und die laufende Anmeldung stehen nur in ciphertext, das haben_audit auslässt.
CREATE TABLE openbuch_mail_accounts (
  id text PRIMARY KEY CHECK (id IN ('google', 'microsoft')),
  client_id text NOT NULL,
  -- Verzeichnis bei Microsoft; leer = jedes
  tenant text NOT NULL DEFAULT '',
  ciphertext bytea NOT NULL,
  address text,
  -- Kennung des Kontos beim Anbieter; anders als die Adresse ändert sie sich nie (Google: sub, Microsoft: tid und oid)
  account_id text,
  from_address text,
  connected_at timestamptz,
  -- Der Anbieter hat den Zugriff beendet
  revoked_at timestamptz,
  -- Woran die letzte Anmeldung scheiterte
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(address, account_id, from_address, connected_at) IN (0, 4)),
  CHECK (revoked_at IS NULL OR address IS NOT NULL)
);
-- Gesendet wird über höchstens eines
CREATE UNIQUE INDEX openbuch_mail_accounts_connected ON openbuch_mail_accounts ((true)) WHERE address IS NOT NULL;
CREATE TRIGGER openbuch_mail_accounts_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_mail_accounts
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_mail_accounts_no_truncate BEFORE TRUNCATE ON openbuch_mail_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
