-- Mehrere Pläne je Wirtschaftsjahr, einer davon aktiv: Er gilt in der BWA und der Liquiditätsvorschau
ALTER TABLE business_plans ADD COLUMN openbuch_name text NOT NULL DEFAULT 'Plan';
ALTER TABLE business_plans ADD COLUMN openbuch_aktiv boolean NOT NULL DEFAULT true;
-- Woraus er entstanden ist, wenn nicht aus Buchungen, etwa „Kopie von Plan 2026“
ALTER TABLE business_plans ADD COLUMN openbuch_vorlage text NOT NULL DEFAULT '';
ALTER TABLE business_plans ADD CONSTRAINT openbuch_business_plans_name CHECK (openbuch_name <> '');
DROP INDEX business_plans_fiscal_year;
CREATE UNIQUE INDEX business_plans_fiscal_year ON business_plans (fiscal_year) WHERE openbuch_aktiv;
CREATE UNIQUE INDEX openbuch_business_plans_jahr_name ON business_plans (fiscal_year, openbuch_name);
