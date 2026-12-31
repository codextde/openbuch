-- Wann der Inhaber einen ausgelegten Beleg bezahlt hat: In der EÜR zählt die Ausgabe an diesem Tag (§ 11 Abs. 2 Satz 1 EStG), etwa die Fahrkarte
-- vom Dezember für eine Reise im Januar. Leer: am Tag der Rechnung
ALTER TABLE openbuch_reise_belege ADD COLUMN bezahlt_am date CHECK (bezahlt_am IS NULL OR ausgelegt);
