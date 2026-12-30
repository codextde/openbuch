-- Getauschte Refresh-Tokens merkt sich jetzt mcp_used_refresh_tokens; die eigene Tabelle dafür fällt weg.
INSERT INTO mcp_used_refresh_tokens (hash, token_id)
SELECT hash, token_id FROM openbuch_oauth_alte_refresh ON CONFLICT DO NOTHING;
DROP TABLE openbuch_oauth_alte_refresh;
