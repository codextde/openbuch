-- Nach der zweiten Prüfung des Sendens: Lohn unter den freien Überweisungen, Ausführung am Tag der Freigabe

-- Gehört zum Lohn, etwa ein nachgezahlter Unterschied: sieht nur, wer das Recht „Lohn“ hat
ALTER TABLE openbuch_ueberweisungen ADD COLUMN lohn boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT openbuch_ueberweisungen_lohn CHECK (NOT lohn OR art = 'frei');
ALTER TABLE openbuch_ueberweisung_posten ADD COLUMN lohn boolean NOT NULL DEFAULT false;

-- Ohne Termin führt die Bank an dem Tag aus, an dem der Auftrag hinausgeht. Gibt ihn jemand erst später frei, steht der Tag hier
ALTER TABLE openbuch_zahlungsauftrag_schritte ADD COLUMN ausfuehrung date,
  ADD CONSTRAINT openbuch_zahlungsauftrag_schritte_ausfuehrung CHECK (ausfuehrung IS NULL OR (stand = 'gesendet' AND nachricht = 'auftrag'));
