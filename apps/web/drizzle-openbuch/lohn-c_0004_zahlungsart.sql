-- Erstattetes Kurzarbeitergeld im Bankabgleich. Eigene Migration: Ein neuer Wert eines Aufzählungstyps ist erst nach dem Commit benutzbar.
ALTER TYPE allocation_kind ADD VALUE IF NOT EXISTS 'kugErstattung';
