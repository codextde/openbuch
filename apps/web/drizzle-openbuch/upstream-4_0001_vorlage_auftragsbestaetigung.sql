-- Die E-Mail zur Auftragsbestätigung heißt jetzt wie in Haben (#4386): Eigene Vorlagen und ihre Anhänge wandern mit. Schon gesendete
-- E-Mails behalten ihre Art, das Protokoll lässt sich nicht ändern
SELECT set_config('haben.actor', 'system:migration', true);--> statement-breakpoint
UPDATE mail_settings SET templates = (templates - 'bestaetigung:de' - 'bestaetigung:en') || jsonb_strip_nulls(jsonb_build_object(
  'auftragsbestaetigung:de', templates -> 'bestaetigung:de', 'auftragsbestaetigung:en', templates -> 'bestaetigung:en'))
  WHERE templates ?| ARRAY['bestaetigung:de', 'bestaetigung:en'];--> statement-breakpoint
UPDATE mail_settings SET named_templates = (
  SELECT jsonb_agg(CASE WHEN vorlage ->> 'kind' = 'bestaetigung' THEN vorlage || '{"kind": "auftragsbestaetigung"}' ELSE vorlage END ORDER BY nr)
  FROM jsonb_array_elements(named_templates) WITH ORDINALITY AS v (vorlage, nr))
  WHERE named_templates @> '[{"kind": "bestaetigung"}]';--> statement-breakpoint
UPDATE letterhead_profiles SET mail_templates = (mail_templates - 'bestaetigung:de' - 'bestaetigung:en') || jsonb_strip_nulls(jsonb_build_object(
  'auftragsbestaetigung:de', mail_templates -> 'bestaetigung:de', 'auftragsbestaetigung:en', mail_templates -> 'bestaetigung:en'))
  WHERE mail_templates ?| ARRAY['bestaetigung:de', 'bestaetigung:en'];--> statement-breakpoint
UPDATE openbuch_mail_files SET kind = 'auftragsbestaetigung' WHERE kind = 'bestaetigung';--> statement-breakpoint
SELECT set_config('haben.actor', '', true);
