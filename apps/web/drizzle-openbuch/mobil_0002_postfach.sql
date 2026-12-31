-- Adresse, an die Lieferanten ihre Rechnungen schicken, und die Rückmeldung an freigegebene Absender
CREATE TABLE openbuch_postfach (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  adresse text NOT NULL DEFAULT '' CHECK (length(adresse) <= 320),
  rueckmeldung boolean NOT NULL DEFAULT false
);
CREATE TRIGGER openbuch_postfach_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_postfach
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_postfach_truncate BEFORE TRUNCATE ON openbuch_postfach
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
