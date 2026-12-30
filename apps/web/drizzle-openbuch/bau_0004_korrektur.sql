-- Storno und Rechnungskorrektur: Grund (steht im Änderungsprotokoll) und ob er auf dem Beleg steht. Eine Korrektur ohne Rechnung in
-- den Büchern, etwa ein Jahresbonus, nennt dazu die betroffenen Rechnungen (§ 31 Abs. 5 UStDV) als [{number, issueDate}].
ALTER TABLE openbuch_invoice_extras
  ADD COLUMN reason text CHECK (reason = btrim(reason) AND char_length(reason) BETWEEN 1 AND 500),
  ADD COLUMN reason_printed boolean NOT NULL DEFAULT false,
  ADD COLUMN concerns jsonb CHECK (jsonb_typeof(concerns) = 'array' AND jsonb_array_length(concerns) BETWEEN 1 AND 50),
  ADD CONSTRAINT openbuch_invoice_extras_reason_printed CHECK (NOT reason_printed OR reason IS NOT NULL);
