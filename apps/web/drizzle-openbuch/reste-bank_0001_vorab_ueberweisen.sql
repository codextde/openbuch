-- Einen Beleg überweisen, bevor er gebucht ist: Betrag des Belegs beim Vorbereiten, damit eine spätere Änderung auffällt.
-- NULL, solange am Beleg noch kein Betrag stand oder die Überweisung vor dieser Spalte entstand
ALTER TABLE openbuch_ueberweisungen ADD COLUMN beleg_betrag bigint CHECK (beleg_betrag > 0);
