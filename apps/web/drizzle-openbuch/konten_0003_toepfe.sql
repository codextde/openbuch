-- Töpfe: Geld auf dem Geschäftskonto gedanklich beiseitelegen. Den Stand rechnet die App aus den Umsätzen (toepfe.ts in
-- @haben/core); hier stehen nur Töpfe, Fassungen ihrer Regel und Bewegungen von Hand. Gebucht wird nichts.
CREATE TABLE openbuch_toepfe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  position smallint NOT NULL DEFAULT 0,
  ziel bigint CHECK (ziel > 0),
  -- Eigenes Konto, auf das der Topf wirklich überwiesen wird
  konto_id uuid REFERENCES bank_accounts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX openbuch_toepfe_name ON openbuch_toepfe (lower(name));

CREATE TABLE openbuch_topf_regeln (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topf_id uuid NOT NULL REFERENCES openbuch_toepfe(id) ON DELETE CASCADE,
  -- Reihenfolge der Fassungen, auch mehrerer an einem Tag
  lfd bigint GENERATED ALWAYS AS IDENTITY,
  ab date NOT NULL,
  art text NOT NULL CHECK (art IN ('prozent', 'netto', 'umsatzsteuer', 'betrag')),
  satz integer CHECK (satz BETWEEN 1 AND 10000),
  betrag bigint CHECK (betrag > 0),
  konten uuid[] NOT NULL DEFAULT '{}',
  kontakte uuid[] NOT NULL DEFAULT '{}',
  arten text[] NOT NULL DEFAULT '{}',
  aktiv boolean NOT NULL DEFAULT true,
  CHECK ((art IN ('prozent', 'netto')) = (satz IS NOT NULL)),
  CHECK ((art = 'betrag') = (betrag IS NOT NULL))
);
CREATE INDEX openbuch_topf_regeln_topf ON openbuch_topf_regeln (topf_id, ab, lfd);

CREATE TABLE openbuch_topf_bewegungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topf_id uuid NOT NULL REFERENCES openbuch_toepfe(id) ON DELETE CASCADE,
  datum date NOT NULL,
  betrag bigint NOT NULL CHECK (betrag <> 0),
  notiz text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_topf_bewegungen_topf ON openbuch_topf_bewegungen (topf_id, datum);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['openbuch_toepfe', 'openbuch_topf_regeln', 'openbuch_topf_bewegungen'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION haben_audit()', t || '_audit', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate()', t || '_no_truncate', t);
  END LOOP;
END;
$$;
