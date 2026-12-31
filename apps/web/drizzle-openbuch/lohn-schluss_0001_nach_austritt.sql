-- Lohn, den die Person im Jahr nach dem Austritt bei anderen bekommt, nach ihrer Angabe: Grundlage der Steuer auf Einmaliges (R 39b.6 Abs. 3 LStR)
ALTER TABLE openbuch_lohn_vortraege DROP CONSTRAINT openbuch_lohn_vortraege_art_check;
ALTER TABLE openbuch_lohn_vortraege ADD CONSTRAINT openbuch_lohn_vortraege_art_check CHECK (art IN ('system', 'vorarbeitgeber', 'nach_austritt'));
