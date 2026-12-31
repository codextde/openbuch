-- Zeile und Übertrag auf Folgeseiten und das Zusammenhalten einer Position verschieben, wo ein Beleg umbricht. Wer schon Belege
-- schreibt, schaltet das selbst ein; nur neue Installationen beginnen damit
SELECT set_config('haben.actor', 'system:migration', true);
UPDATE letterhead_profiles
SET settings = settings || jsonb_build_object('blatt', '{"folgekopf": false, "uebertrag": false, "zusammenhalten": false}'::jsonb || coalesce(settings -> 'blatt', '{}'))
WHERE EXISTS (SELECT FROM invoices) OR EXISTS (SELECT FROM quotes) OR EXISTS (SELECT FROM delivery_notes);
-- Ohne gespeicherte Gestaltung gälten sonst die Vorgaben
INSERT INTO letterhead_profiles (name, is_default, settings)
SELECT 'Standard', true, '{"blatt": {"folgekopf": false, "uebertrag": false, "zusammenhalten": false}}'
WHERE (EXISTS (SELECT FROM invoices) OR EXISTS (SELECT FROM quotes) OR EXISTS (SELECT FROM delivery_notes))
  AND NOT EXISTS (SELECT FROM letterhead_profiles WHERE is_default)
ON CONFLICT DO NOTHING;
