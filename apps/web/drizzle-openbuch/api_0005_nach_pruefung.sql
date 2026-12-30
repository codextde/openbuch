-- Webhooks, deren Empfänger nicht antwortet: gezählt je Zeitüberschreitung in Folge. Nach zu vielen pausiert OpenBuch den
-- Webhook (modules/webhooks/stoerung.ts). Betriebsdaten, ohne Audit-Log; das Pausieren selbst steht am Webhook im Protokoll.
CREATE TABLE openbuch_webhook_stoerungen (
  webhook_id uuid PRIMARY KEY REFERENCES webhooks (id) ON DELETE CASCADE,
  seit timestamptz NOT NULL DEFAULT now(),
  anzahl integer NOT NULL DEFAULT 1,
  pausiert_at timestamptz
);

-- Gespeicherte Antworten der REST-API nur noch verschlüsselt: Darin kann ein Geheimnis stehen, etwa das eines neuen Webhooks.
-- Die bisherigen sind höchstens einen Tag alt und fallen weg.
DELETE FROM openbuch_api_wiederholungen;
ALTER TABLE openbuch_api_wiederholungen DROP COLUMN antwort, DROP COLUMN location, ADD COLUMN antwort bytea;

-- Schon getauschte Refresh-Tokens einer OAuth-Verbindung als SHA-256: Taucht eins wieder auf, hat es jemand kopiert, und die
-- Verbindung endet. mcp_tokens kennt nur das letzte.
CREATE TABLE openbuch_oauth_alte_refresh (
  hash text PRIMARY KEY CHECK (hash ~ '^[0-9a-f]{64}$'),
  token_id uuid NOT NULL REFERENCES mcp_tokens (id) ON DELETE CASCADE,
  getauscht_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_oauth_alte_refresh_token ON openbuch_oauth_alte_refresh (token_id, getauscht_at);

-- Zwei neue Rechte für das, was vorhandene Tokens schon können: Webhooks ins eigene Netz und die Bankdaten der Kontakte. Wer
-- sein Token selbst angelegt hat, behält beides. Eine App bekommt es nur, wenn der Inhaber es auf der Zustimmungsseite anhakt.
UPDATE mcp_tokens SET scopes = scopes || '{webhooks:intern}'::text[]
  WHERE oauth_client_id IS NULL AND 'webhooks:verwalten' = ANY (scopes) AND 'webhooks:intern' <> ALL (scopes);
UPDATE mcp_tokens SET scopes = scopes || '{kontakte:bankdaten}'::text[]
  WHERE oauth_client_id IS NULL AND scopes && '{kontakte:lesen,kontakte:schreiben}'::text[] AND 'kontakte:bankdaten' <> ALL (scopes);

-- Sortiert Nummern wie die App: RE-2 vor RE-10. Ohne ICU gilt die Vorgabe der Datenbank.
DO $$
BEGIN
  CREATE COLLATION haben_openbuch_natuerlich (provider = icu, locale = 'de-u-kn');
EXCEPTION WHEN feature_not_supported OR invalid_parameter_value THEN
  CREATE COLLATION haben_openbuch_natuerlich FROM "default";
END $$;

-- Wann eine Ratenzahlung zuletzt anders wurde (Rest fällig gestellt, aufgehoben), für „geändert seit“ in der REST-API. Der
-- Auslöser läuft nach installment_plans_fixed, das jede andere Änderung an der Zeile abweist: Postgres nimmt sie nach Namen.
ALTER TABLE installment_plans ADD COLUMN openbuch_geaendert_at timestamptz;
CREATE FUNCTION haben_openbuch_ratenzahlung_geaendert() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.openbuch_geaendert_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER installment_plans_openbuch_geaendert BEFORE UPDATE ON installment_plans
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ratenzahlung_geaendert();

-- E-Mail und Anschrift eines Kontakts ändert der KI-Assistent nicht selbst, er schlägt es vor. Übernommen wird in der App.
CREATE TABLE openbuch_kontakt_vorschlaege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id uuid NOT NULL REFERENCES mcp_tokens (id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  felder jsonb NOT NULL,
  entschieden_at timestamptz,
  uebernommen boolean,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_kontakt_vorschlaege_entscheidung CHECK ((entschieden_at IS NULL) = (uebernommen IS NULL))
);
CREATE UNIQUE INDEX openbuch_kontakt_vorschlaege_offen ON openbuch_kontakt_vorschlaege (token_id, contact_id) WHERE entschieden_at IS NULL;
CREATE INDEX openbuch_kontakt_vorschlaege_kontakt ON openbuch_kontakt_vorschlaege (contact_id);
CREATE TRIGGER openbuch_kontakt_vorschlaege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kontakt_vorschlaege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kontakt_vorschlaege_no_truncate BEFORE TRUNCATE ON openbuch_kontakt_vorschlaege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
