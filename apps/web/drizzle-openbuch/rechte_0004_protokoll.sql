-- Grund eines Stornos zu Rechnung und freier Buchung; Belege haben ihn in document_cancellations, die Kasse im Text der Gegenzeile
CREATE TABLE openbuch_stornogruende (
  -- Stornorechnung oder Gegenbuchung
  id uuid PRIMARY KEY,
  art text NOT NULL CHECK (art IN ('rechnung', 'buchung')),
  grund text NOT NULL CHECK (length(btrim(grund)) BETWEEN 1 AND 500),
  von text NOT NULL,
  erstellt_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_stornogruende_append_only BEFORE UPDATE OR DELETE ON openbuch_stornogruende
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_stornogruende_audit AFTER INSERT ON openbuch_stornogruende
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_stornogruende_truncate BEFORE TRUNCATE ON openbuch_stornogruende
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Gerät und auf Wunsch IP-Adresse je Anmeldung. Ohne Audit-Trigger: Aus dem Änderungsprotokoll ließe sich eine
-- IP-Adresse nicht mehr löschen (Art. 5 Abs. 1 Buchst. e DSGVO)
CREATE TABLE openbuch_anmeldungen (
  -- user_logins.id
  id bigint PRIMARY KEY,
  user_id text NOT NULL,
  geraet text NOT NULL DEFAULT '' CHECK (length(geraet) <= 120),
  ip text CHECK (length(ip) <= 60),
  erstellt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_anmeldungen_person ON openbuch_anmeldungen (user_id, erstellt_at);
CREATE INDEX openbuch_anmeldungen_ip ON openbuch_anmeldungen (erstellt_at) WHERE ip IS NOT NULL;

CREATE TABLE openbuch_sicherheit (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ip_speichern boolean NOT NULL DEFAULT false
);
CREATE TRIGGER openbuch_sicherheit_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_sicherheit
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_sicherheit_truncate BEFORE TRUNCATE ON openbuch_sicherheit
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
