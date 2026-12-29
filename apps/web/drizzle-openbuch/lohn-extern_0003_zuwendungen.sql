-- Wer ein Geschenk oder eine freiwillige Leistung bekommen hat (docs/belege-kategorien.md). Neben dem versiegelten Beleg, damit
-- sich die Empfänger auch nach dem Buchen ergänzen lassen; jede Änderung steht im Audit-Log.
CREATE TABLE openbuch_zuwendungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  art text NOT NULL CHECK (art IN ('geschenk', 'mitarbeiter')),
  empfaenger text NOT NULL CHECK (char_length(empfaenger) BETWEEN 1 AND 120),
  -- Wert in Cent: Geschenke netto, ohne Vorsteuerabzug brutto (§ 9b Abs. 1 EStG); Sachbezüge brutto (§ 8 Abs. 2 Satz 1 EStG)
  betrag integer NOT NULL CHECK (betrag > 0),
  angelegt_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX openbuch_zuwendungen_empfaenger ON openbuch_zuwendungen (document_id, art, lower(empfaenger));
CREATE INDEX openbuch_zuwendungen_name ON openbuch_zuwendungen (art, lower(empfaenger));

CREATE TRIGGER openbuch_zuwendungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_zuwendungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_zuwendungen_no_truncate BEFORE TRUNCATE ON openbuch_zuwendungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
