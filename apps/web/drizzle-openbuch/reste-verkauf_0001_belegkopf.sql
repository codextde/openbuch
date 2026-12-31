-- Eigener Titel („Leistungsnachweis“) und Markenprofil im Lieferscheinentwurf; festgeschrieben stehen beide im Dokument.
-- letterhead_profile_id gilt nur ohne Auftragsbestätigung, Angebot und Rechnung, sonst kommt das Profil von dort; null = Standardprofil
ALTER TABLE delivery_note_drafts
  ADD COLUMN title text CHECK (btrim(title) <> '' AND char_length(title) <= 60),
  ADD COLUMN letterhead_profile_id uuid REFERENCES letterhead_profiles(id) ON DELETE SET NULL;
