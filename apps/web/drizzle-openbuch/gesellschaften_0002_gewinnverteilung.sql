-- Gewinnverteilung, Übernahmewerte und Sonderbetriebsvermögen der Personengesellschaften (docs/personengesellschaft-gewinn.md,
-- docs/personengesellschaft-steuern.md)

-- Was der Gesellschaftsvertrag vor dem Schlüssel (gbr_shares) regelt, je Wirtschaftsjahr. Ohne Zeile gilt das Gesetz.
CREATE TABLE openbuch_profit_rules (
  year integer PRIMARY KEY CHECK (year BETWEEN 2000 AND 2100),
  -- Zins auf das Kapital zu Jahresbeginn in Basispunkten
  interest integer NOT NULL DEFAULT 0 CHECK (interest BETWEEN 0 AND 10000),
  interest_basis text NOT NULL DEFAULT 'fest' CHECK (interest_basis IN ('fest', 'gesamt')),
  only_from_profit boolean NOT NULL DEFAULT true,
  general_account text NOT NULL DEFAULT 'variabel' CHECK (general_account IN ('variabel', 'darlehen')),
  limited_account text NOT NULL DEFAULT 'variabel' CHECK (limited_account IN ('variabel', 'darlehen')),
  loss_account boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Feste Beträge je Gesellschafter vor dem Rest, etwa die Haftungsvergütung der Komplementärin
CREATE TABLE openbuch_profit_advances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  partner_number integer NOT NULL REFERENCES gbr_partners (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('taetigkeit', 'haftung', 'sonstig')),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (year, partner_number, kind)
);

-- Gebuchte Verteilung mit den Werten, aus denen sie gerechnet ist; ihre Buchungen tragen die id als source_id
CREATE TABLE openbuch_profit_distributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  net_income bigint NOT NULL,
  figures jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_profit_distributions_year ON openbuch_profit_distributions (year);

-- Werte je Gesellschafter und Jahr, die nicht in den Büchern der Gesellschaft stehen: Ergänzungsbilanz (§ 15 Abs. 1 Satz 1 Nr. 2 EStG)
-- und die Feststellungen nach § 15a Abs. 4 EStG aus früheren Bescheiden. NULL = nicht eingetragen
CREATE TABLE openbuch_partner_tax_inputs (
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  partner_number integer NOT NULL REFERENCES gbr_partners (id) ON DELETE RESTRICT,
  supplementary_result bigint CHECK (supplementary_result BETWEEN -100000000000 AND 100000000000),
  supplementary_capital bigint CHECK (supplementary_capital BETWEEN -100000000000 AND 100000000000),
  -- Zu Beginn des Jahres: verrechenbarer Verlust, schon genutzter erweiterter Verlustausgleich, ausgleichsfähige Verluste der zehn Vorjahre
  offsettable_loss bigint CHECK (offsettable_loss BETWEEN 0 AND 100000000000),
  liability_used bigint CHECK (liability_used BETWEEN 0 AND 100000000000),
  deducted_losses bigint CHECK (deducted_losses BETWEEN 0 AND 100000000000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (year, partner_number)
);

-- Sonderbetriebsvermögen als Übergabeliste; es steht nicht in den Büchern der Gesellschaft (§ 264c Abs. 3 HGB)
CREATE TABLE openbuch_special_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_number integer NOT NULL REFERENCES gbr_partners (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('wirtschaftsgut', 'schuld')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  since date NOT NULL,
  until date,
  amount bigint NOT NULL CHECK (amount BETWEEN 0 AND 100000000000),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_special_assets_period CHECK (until IS NULL OR until >= since)
);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['openbuch_profit_rules', 'openbuch_profit_advances', 'openbuch_profit_distributions',
    'openbuch_partner_tax_inputs', 'openbuch_special_assets'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION haben_audit()', t || '_audit', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate()', t || '_no_truncate', t);
  END LOOP;
END;
$$;
CREATE TRIGGER openbuch_profit_distributions_append_only BEFORE UPDATE OR DELETE ON openbuch_profit_distributions
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
