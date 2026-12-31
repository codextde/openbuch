-- Insolvenz: Verfahren eröffnet oder mangels Masse abgelehnt, und die Unternehmensnummer, die die Berufsgenossenschaft für die
-- Zeit danach vergibt (docs/lohn-ende.md)
ALTER TABLE openbuch_lohn_ende
  ADD COLUMN abgelehnt boolean NOT NULL DEFAULT false,
  ADD COLUMN unternehmensnummer text NOT NULL DEFAULT '' CHECK (unternehmensnummer ~ '^([0-9]{15})?$'),
  ADD CONSTRAINT openbuch_lohn_ende_insolvenz CHECK (art = 'insolvenz' OR (NOT abgelehnt AND unternehmensnummer = ''));
