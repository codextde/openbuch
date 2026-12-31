-- Limited mit Zweigniederlassung in Deutschland (docs/limited.md) und Einlage eines stillen Gesellschafters (docs/stille-gesellschaft.md)
ALTER TABLE company DROP CONSTRAINT company_rechtsform;
ALTER TABLE company ADD CONSTRAINT company_rechtsform
  CHECK (rechtsform IN ('einzelunternehmen', 'ek', 'gbr', 'partg', 'ohg', 'kg', 'gmbh_co_kg', 'gmbh', 'ug', 'eg', 'ltd'));
ALTER TABLE company DROP CONSTRAINT company_bilanz_ab_jahr;
ALTER TABLE company ADD CONSTRAINT company_bilanz_ab_jahr
  CHECK ((bilanz_ab_jahr IS NULL AND bilanz_einstieg IS NULL)
    OR (rechtsform NOT IN ('gmbh', 'ug', 'eg', 'ltd') AND bilanz_ab_jahr IS NOT NULL AND bilanz_ab_jahr BETWEEN 2000 AND 2100
      AND bilanz_einstieg IS NOT NULL AND bilanz_einstieg IN ('wechsel', 'direkt')));
-- Register der deutschen Zweigniederlassung für Geschäftsbriefe (§ 35a Abs. 4 GmbHG); Sitz und Register im Gründungsstaat stehen in sitz,
-- registergericht und registernummer
ALTER TABLE company ADD COLUMN openbuch_zweigniederlassung text NOT NULL DEFAULT '' CHECK (char_length(openbuch_zweigniederlassung) <= 100);
ALTER TABLE company ADD COLUMN openbuch_zweigniederlassung_registergericht text NOT NULL DEFAULT ''
  CHECK (char_length(openbuch_zweigniederlassung_registergericht) <= 100);
ALTER TABLE company ADD COLUMN openbuch_zweigniederlassung_registernummer text NOT NULL DEFAULT ''
  CHECK (char_length(openbuch_zweigniederlassung_registernummer) <= 40);

ALTER TABLE openbuch_posten DROP CONSTRAINT openbuch_posten_art_check;
ALTER TABLE openbuch_posten ADD CONSTRAINT openbuch_posten_art_check CHECK (art IN ('reisekosten', 'kautionErhalten', 'kautionGezahlt', 'durchlaufend',
  'darlehenGegeben', 'gesellschafterdarlehen', 'gesellschafterforderung', 'stilleBeteiligung', 'anzahlung'));
