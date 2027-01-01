-- „Ist diese Zuordnung aufgehoben?“ steht in fast jeder Liste der Bank. Ohne Index liest PostgreSQL dafür je Umsatz die ganze Tabelle:
-- Die Seite Verträge brauchte so mit dem vollen Jahr einer größeren Firma (20.000 Zuordnungen) fast vier Sekunden.
CREATE INDEX openbuch_allocations_reverses ON allocations (reverses_id) WHERE reverses_id IS NOT NULL;
