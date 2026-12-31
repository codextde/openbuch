-- Feiertage in der Kurzarbeit, für die nur Lohn in Höhe des Kurzarbeitergeldes gezahlt wird (§ 2 Abs. 2 EFZG, docs/lohn-kurzarbeit.md)
ALTER TABLE openbuch_kurzarbeit_monate ADD COLUMN feiertag integer NOT NULL DEFAULT 0;
ALTER TABLE openbuch_kurzarbeit_monate ADD CONSTRAINT openbuch_kurzarbeit_monate_feiertag CHECK (feiertag >= 0 AND ausfall + krank + feiertag <= soll_stunden);
