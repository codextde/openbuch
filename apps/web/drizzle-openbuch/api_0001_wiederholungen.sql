-- REST-API: Antworten auf Aufrufe mit dem Kopf Idempotency-Key. Wiederholt ein Programm einen Aufruf nach einer abgerissenen
-- Verbindung, bekommt es dieselbe Antwort, statt ein zweites Mal zu buchen. Betriebsdaten, nach einem Tag gelöscht, ohne Audit-Log.
CREATE TABLE openbuch_api_wiederholungen (
  token_id uuid NOT NULL REFERENCES mcp_tokens (id) ON DELETE CASCADE,
  schluessel text NOT NULL CHECK (length(schluessel) BETWEEN 1 AND 200),
  anfrage text NOT NULL CHECK (anfrage ~ '^[0-9a-f]{64}$'),
  status integer,
  antwort jsonb,
  location text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (token_id, schluessel)
);
CREATE INDEX openbuch_api_wiederholungen_alter ON openbuch_api_wiederholungen (created_at);
