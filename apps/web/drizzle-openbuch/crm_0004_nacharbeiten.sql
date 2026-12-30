-- Mitteilungen auf einem Gerät enden mit der Sitzung, in der jemand sie eingeschaltet hat, gleich auf welchem Weg sie endet.
-- Von den bisherigen Geräten ist keine Sitzung bekannt; sie melden sich beim nächsten Öffnen von OpenBuch wieder an
DELETE FROM openbuch_push_abos;
ALTER TABLE openbuch_push_abos
  ADD COLUMN session_id text NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  -- Benachrichtigungen, die auf diesem Gerät noch ankommen sollen, und wann der nächste Versuch ist (null: sofort)
  ADD COLUMN wartet uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN versuche smallint NOT NULL DEFAULT 0,
  ADD COLUMN naechster_at timestamptz;
CREATE INDEX openbuch_push_abos_session ON openbuch_push_abos (session_id);

-- Kommt eine E-Mail nicht an, wartet der nächste Versuch immer länger. Lehnt der Mailserver die Adresse ab, steht sie in
-- mail_abgelehnt: Dorthin geht erst wieder etwas, wenn die Person eine andere hat oder ihre Wahl neu speichert
ALTER TABLE openbuch_benachrichtigung_wahl
  ADD COLUMN mail_versuche smallint NOT NULL DEFAULT 0,
  ADD COLUMN mail_naechster_at timestamptz,
  ADD COLUMN mail_abgelehnt text;

-- Kontakt einer Aufgabe: bei einer zu einem Beleg der, dem der Beleg heute gehört, auch wenn er inzwischen berichtigt ist
CREATE FUNCTION haben_openbuch_aufgabe_kontakt(aufgabe openbuch_aufgaben) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN aufgabe.quote_id IS NOT NULL THEN (SELECT haben_openbuch_kontakt(id, contact_id) FROM quotes WHERE id = aufgabe.quote_id)
    WHEN aufgabe.order_confirmation_id IS NOT NULL THEN (SELECT haben_openbuch_kontakt(id, contact_id) FROM order_confirmations WHERE id = aufgabe.order_confirmation_id)
    WHEN aufgabe.delivery_note_id IS NOT NULL THEN (SELECT haben_openbuch_kontakt(id, contact_id) FROM delivery_notes WHERE id = aufgabe.delivery_note_id)
    WHEN aufgabe.invoice_id IS NOT NULL THEN (SELECT haben_openbuch_kontakt(id, contact_id) FROM invoices WHERE id = aufgabe.invoice_id)
    WHEN aufgabe.document_id IS NOT NULL THEN (SELECT haben_openbuch_kontakt(id, supplier_contact_id) FROM documents WHERE id = aufgabe.document_id)
    ELSE aufgabe.contact_id
  END
$$;
