-- Bankumsatz, dessen Zweck noch offen ist: geparkt auf Durchlaufenden Posten, bis er neu zugeordnet wird
ALTER TYPE allocation_kind ADD VALUE IF NOT EXISTS 'zuKlaeren';
