-- Wohnsitz in Belgien: 8 % weniger Lohnsteuer (Art. 2 des Zusatzabkommens vom 5.11.2002, docs/lohn-ausland.md)
ALTER TABLE openbuch_lohn_ausland DROP CONSTRAINT openbuch_lohn_ausland_art_check;
ALTER TABLE openbuch_lohn_ausland ADD CONSTRAINT openbuch_lohn_ausland_art_check CHECK (art IN ('wohnsitz', 'schweiz', 'belgien', 'dba', 'ate'));
ALTER TABLE openbuch_lohn_ausland ADD CONSTRAINT openbuch_lohn_ausland_belgien CHECK (art <> 'belgien' OR staat = 'BE');
