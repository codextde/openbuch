-- Wer beim Vorbereiten als Lieferant am Beleg stand: Ändert ihn danach jemand, fragt die Liste nach, bevor sie überweist.
-- IBAN und Empfänger, wie die Person sie sah, stehen in den vorhandenen Spalten. NULL, wenn die Überweisung vor dieser Spalte entstand
ALTER TABLE openbuch_ueberweisungen ADD COLUMN beleg_empfaenger text;
