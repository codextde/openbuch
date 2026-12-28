-- Einstellungen der Erweiterungen von OpenBuch, je Bereich ein Eintrag
CREATE TABLE openbuch_einstellungen (
  bereich text PRIMARY KEY,
  werte jsonb NOT NULL DEFAULT '{}'::jsonb,
  geaendert_at timestamptz NOT NULL DEFAULT now()
);
