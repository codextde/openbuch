-- Das Ziel gehört zur Fassung der Regel: Ein geändertes Ziel gilt ab seinem Tag und verteilt Vergangenes nicht neu
ALTER TABLE openbuch_topf_regeln ADD COLUMN ziel bigint CHECK (ziel > 0);
UPDATE openbuch_topf_regeln r SET ziel = t.ziel FROM openbuch_toepfe t WHERE t.id = r.topf_id AND t.ziel IS NOT NULL;
ALTER TABLE openbuch_toepfe DROP COLUMN ziel;
