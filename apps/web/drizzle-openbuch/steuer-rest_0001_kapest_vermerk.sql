-- Kapitalertragsteuer-Anmeldung in Mein ELSTER oder von der Steuerberatung abgegeben (§ 45a Abs. 1 EStG); höchstens ein Vermerk je Ausschüttung
CREATE TABLE openbuch_kapest_vermerke (
  dividend_id uuid PRIMARY KEY REFERENCES dividends (id),
  abgegeben_am date NOT NULL,
  transferticket text CHECK (length(transferticket) <= 60),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_kapest_vermerke_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_kapest_vermerke
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_kapest_vermerke_no_truncate BEFORE TRUNCATE ON openbuch_kapest_vermerke
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
