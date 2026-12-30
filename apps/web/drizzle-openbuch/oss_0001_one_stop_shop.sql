-- One-Stop-Shop, EU-Regelung (§ 18j UStG): ab wann die Steuer des Ziellands gilt und ab wann wieder die deutsche
CREATE TABLE openbuch_oss_wechsel (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ab date NOT NULL,
  verfahren text NOT NULL CHECK (verfahren IN ('zielland', 'inland')),
  -- Schwelle von 10.000 € überschritten oder auf sie verzichtet (§ 3a Abs. 5 Satz 4, § 3c Abs. 4 Satz 2 UStG)
  grund text CHECK (grund IN ('schwelle', 'verzicht')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_oss_wechsel_ab CHECK (ab >= '2021-07-01'),
  CONSTRAINT openbuch_oss_wechsel_grund CHECK ((verfahren = 'zielland') = (grund IS NOT NULL)),
  CONSTRAINT openbuch_oss_wechsel_einmal UNIQUE (ab)
);
CREATE TRIGGER openbuch_oss_wechsel_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_oss_wechsel
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_oss_wechsel_no_truncate BEFORE TRUNCATE ON openbuch_oss_wechsel
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Abgegebene Steuererklärung je Kalendervierteljahr mit den gemeldeten Zeilen und Berichtigungen; nur anhängen
CREATE TABLE openbuch_oss_meldungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jahr smallint NOT NULL CHECK (jahr BETWEEN 2021 AND 2100),
  quartal smallint NOT NULL CHECK (quartal BETWEEN 1 AND 4),
  abgegeben_am date NOT NULL,
  -- Zeilen je Art, Land und Satz (OssZeile), Berichtigungen früherer Quartale je Land (OssBerichtigung) in Cent
  zeilen jsonb NOT NULL CHECK (jsonb_typeof(zeilen) = 'array'),
  berichtigungen jsonb NOT NULL CHECK (jsonb_typeof(berichtigungen) = 'array'),
  zahlbetrag bigint NOT NULL CHECK (zahlbetrag >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Aufzeichnungen beginnen mit dem Verfahren
  CONSTRAINT openbuch_oss_meldungen_beginn CHECK (jahr > 2021 OR quartal >= 3)
);
CREATE INDEX openbuch_oss_meldungen_quartal ON openbuch_oss_meldungen (jahr, quartal);
CREATE TRIGGER openbuch_oss_meldungen_append_only BEFORE UPDATE OR DELETE ON openbuch_oss_meldungen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_oss_meldungen_audit AFTER INSERT ON openbuch_oss_meldungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_oss_meldungen_no_truncate BEFORE TRUNCATE ON openbuch_oss_meldungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Irrtümlich vermerkte Abgabe zurückgenommen; die Meldung selbst bleibt stehen
CREATE TABLE openbuch_oss_meldung_ruecknahmen (
  meldung_id uuid PRIMARY KEY REFERENCES openbuch_oss_meldungen (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER openbuch_oss_meldung_ruecknahmen_append_only BEFORE UPDATE OR DELETE ON openbuch_oss_meldung_ruecknahmen
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_oss_meldung_ruecknahmen_audit AFTER INSERT ON openbuch_oss_meldung_ruecknahmen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_oss_meldung_ruecknahmen_no_truncate BEFORE TRUNCATE ON openbuch_oss_meldung_ruecknahmen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
