-- Vom Inhaber eingetragene Apps bleiben auch ohne Verbindung bestehen; selbst angemeldete Clients räumt die Registrierung auf
ALTER TABLE mcp_oauth_clients ADD COLUMN openbuch_von_hand boolean NOT NULL DEFAULT false;
-- Apps anderer Anbieter dürfen sich selbst anmelden (RFC 7591), sonst nur Claude und lokale Clients
ALTER TABLE company ADD COLUMN openbuch_apps_selbst boolean NOT NULL DEFAULT false;

-- Welche Token schon als bald ablaufend gemeldet sind (Ereignis token.laeuft_ab), je Ende und Stufe einmal
CREATE TABLE openbuch_token_hinweise (
  token_id uuid NOT NULL REFERENCES mcp_tokens (id) ON DELETE CASCADE,
  ende date NOT NULL,
  stufe integer NOT NULL,
  gemeldet_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_token_hinweise_pkey PRIMARY KEY (token_id, ende, stufe)
);
