-- Zahlungen im Bankabgleich, die Posten einer Lohnbuchung aus dem Lohnbüro ausgleichen. Eigene Migration: Ein neuer Wert
-- eines Aufzählungstyps ist erst nach dem Commit benutzbar.
ALTER TYPE allocation_kind ADD VALUE IF NOT EXISTS 'vermoegensbildung';
ALTER TYPE allocation_kind ADD VALUE IF NOT EXISTS 'lohnEinbehalt';
ALTER TYPE allocation_kind ADD VALUE IF NOT EXISTS 'lohnVorschuss';
ALTER TYPE allocation_kind ADD VALUE IF NOT EXISTS 'aagErstattung';
