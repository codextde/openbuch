-- Das neue Format landet im Audit-Log; der Akteur muss system:migration sein (app-version.ts)
SELECT set_config('haben.actor', 'system:migration', true);--> statement-breakpoint
SELECT haben_migration_begin();--> statement-breakpoint
-- Umsätze (Kz 35/36) und innergemeinschaftliche Erwerbe (Kz 95/98) zu 16 % und 5 % aus dem 2. Halbjahr 2020, Vordruck USt 1 A
-- 2026 Zeilen 16 und 28. Ohne Standardwert: Gesendete Anmeldungen behalten NULL, ihre Siegel bleiben in ihrem Format
-- (docs/entwicklung-migrationen.md, Versiegelte Tabellen ändern).
ALTER TABLE "vat_returns" ADD COLUMN "kz35" bigint;--> statement-breakpoint
ALTER TABLE "vat_returns" ADD COLUMN "kz36" bigint;--> statement-breakpoint
ALTER TABLE "vat_returns" ADD COLUMN "kz95" bigint;--> statement-breakpoint
ALTER TABLE "vat_returns" ADD COLUMN "kz98" bigint;--> statement-breakpoint
DO $$
DECLARE
  spec jsonb := jsonb_build_object('art', 'vat_returns', 'tabelle', 'vat_returns', 'teile', jsonb_build_array(
    jsonb_build_object('tabelle', 'vat_return_filings', 'fk', 'vat_return_id', 'reihenfolge', jsonb_build_array('id'))));
BEGIN
  EXECUTE haben_seal_builder_sql('haben_openbuch_doc_vat_returns_andere_saetze', spec);
  PERFORM haben_seal_format('vat_returns', 'haben_openbuch_doc_vat_returns_andere_saetze', haben_seal_paths('vat_returns', spec));
END;
$$;
--> statement-breakpoint
SELECT haben_migration_check();--> statement-breakpoint
SELECT set_config('haben.actor', '', true);
