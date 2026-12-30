-- Weitere Rechtsformen: PartG, OHG, KG, GmbH & Co. KG und eG (docs/personengesellschaft.md, docs/genossenschaft.md)
ALTER TABLE company DROP CONSTRAINT company_rechtsform;
ALTER TABLE company ADD CONSTRAINT company_rechtsform
  CHECK (rechtsform IN ('einzelunternehmen', 'ek', 'gbr', 'partg', 'ohg', 'kg', 'gmbh_co_kg', 'gmbh', 'ug', 'eg'));
-- Auch GbR und PartG dürfen bilanzieren (§ 4 Abs. 1 EStG); eine OHG oder KG behält den Bilanzbeginn aus ihrer Zeit als GbR
ALTER TABLE company DROP CONSTRAINT company_bilanz_ab_jahr;
ALTER TABLE company ADD CONSTRAINT company_bilanz_ab_jahr
  CHECK ((bilanz_ab_jahr IS NULL AND bilanz_einstieg IS NULL)
    OR (rechtsform NOT IN ('gmbh', 'ug', 'eg') AND bilanz_ab_jahr IS NOT NULL AND bilanz_ab_jahr BETWEEN 2000 AND 2100
      AND bilanz_einstieg IS NOT NULL AND bilanz_einstieg IN ('wechsel', 'direkt')));

-- GmbH und UG vor der Eintragung („i. Gr.“, § 11 Abs. 1 GmbHG) und der Tag der Eintragung ins Register
ALTER TABLE company ADD COLUMN openbuch_in_gruendung boolean NOT NULL DEFAULT false;
ALTER TABLE company ADD COLUMN openbuch_eingetragen_am date;
-- GmbH & Co. KG: Angaben zur Komplementärin für Geschäftsbriefe (§ 125 Abs. 1 Satz 2, § 177a HGB); ihre Geschäftsführer stehen in geschaeftsfuehrer
ALTER TABLE company ADD COLUMN openbuch_komplementaerin text NOT NULL DEFAULT '' CHECK (char_length(openbuch_komplementaerin) <= 200);
ALTER TABLE company ADD COLUMN openbuch_komplementaerin_sitz text NOT NULL DEFAULT '' CHECK (char_length(openbuch_komplementaerin_sitz) <= 100);
ALTER TABLE company ADD COLUMN openbuch_komplementaerin_registergericht text NOT NULL DEFAULT ''
  CHECK (char_length(openbuch_komplementaerin_registergericht) <= 100);
ALTER TABLE company ADD COLUMN openbuch_komplementaerin_registernummer text NOT NULL DEFAULT ''
  CHECK (char_length(openbuch_komplementaerin_registernummer) <= 40);

-- Was die Feststellung der Einkünfte, die E-Bilanz und die Kapitalkonten über den Namen hinaus brauchen. Ohne Zeile gilt: natürliche
-- Person, persönlich haftend.
CREATE TABLE openbuch_partner_details (
  partner_number integer PRIMARY KEY REFERENCES gbr_partners (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'vollhafter' CHECK (role IN ('vollhafter', 'teilhafter')),
  person text NOT NULL DEFAULT 'natuerlich' CHECK (person IN ('natuerlich', 'gesellschaft', 'koerperschaft')),
  street text NOT NULL DEFAULT '' CHECK (char_length(street) <= 200),
  postal_code text NOT NULL DEFAULT '' CHECK (char_length(postal_code) <= 10),
  city text NOT NULL DEFAULT '' CHECK (char_length(city) <= 100),
  country text NOT NULL DEFAULT 'DE' CHECK (country ~ '^[A-Z]{2}$'),
  -- Steuernummer beim Wohnsitz- bzw. Betriebsfinanzamt und IdNr. (§ 139b AO), bei Gesellschaften leer
  tax_number text NOT NULL DEFAULT '' CHECK (char_length(tax_number) <= 20),
  tax_office text NOT NULL DEFAULT '' CHECK (char_length(tax_office) <= 100),
  tax_id text NOT NULL DEFAULT '' CHECK (tax_id = '' OR tax_id ~ '^[0-9]{11}$'),
  birth_date date,
  entered_on date,
  left_on date,
  -- Empfangsbevollmächtigte Person für Bescheide der Gesellschaft (§ 183 AO)
  receives_notices boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_partner_details_period CHECK (left_on IS NULL OR entered_on IS NULL OR left_on >= entered_on)
);
CREATE UNIQUE INDEX openbuch_partner_details_notices ON openbuch_partner_details (receives_notices) WHERE receives_notices;

-- Vereinbarte Einlage laut Vertrag und, beim Kommanditisten, die eingetragene Haftsumme (§ 162 Abs. 1, § 172 Abs. 1 HGB) ab einem Tag
CREATE TABLE openbuch_partner_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_number integer NOT NULL REFERENCES gbr_partners (id) ON DELETE CASCADE,
  valid_from date NOT NULL,
  agreed bigint NOT NULL CHECK (agreed BETWEEN 0 AND 100000000000),
  liability bigint CHECK (liability BETWEEN 0 AND 100000000000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (partner_number, valid_from)
);

CREATE TRIGGER openbuch_partner_details_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_partner_details
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_partner_details_no_truncate BEFORE TRUNCATE ON openbuch_partner_details
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_partner_contributions_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_partner_contributions
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_partner_contributions_no_truncate BEFORE TRUNCATE ON openbuch_partner_contributions
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
