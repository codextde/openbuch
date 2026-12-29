-- Zusammenfassende Meldung monatlich (§ 18a Abs. 1 UStG): ab welchem Monat sie gilt und ab wann wieder das Quartal
CREATE TABLE openbuch_zm_wechsel (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jahr smallint NOT NULL,
  monat smallint NOT NULL,
  monatlich boolean NOT NULL,
  CONSTRAINT openbuch_zm_wechsel_jahr CHECK (jahr BETWEEN 2000 AND 2100),
  -- Zurück zum Quartal nur mit dessen Beginn
  CONSTRAINT openbuch_zm_wechsel_monat CHECK (monat BETWEEN 1 AND 12 AND (monatlich OR monat IN (1, 4, 7, 10))),
  CONSTRAINT openbuch_zm_wechsel_einmal UNIQUE (jahr, monat)
);
CREATE TRIGGER openbuch_zm_wechsel_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_zm_wechsel
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zm_wechsel_no_truncate BEFORE TRUNCATE ON openbuch_zm_wechsel
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Auch die Abgabe einer Monatsmeldung an anderer Stelle lässt sich vermerken, wie zm_submissions sie schon kennt
ALTER TABLE zm_filings DROP CONSTRAINT zm_filings_month;
ALTER TABLE zm_filings ADD CONSTRAINT zm_filings_month CHECK ((month BETWEEN 1 AND 12) OR (month BETWEEN 41 AND 45));
