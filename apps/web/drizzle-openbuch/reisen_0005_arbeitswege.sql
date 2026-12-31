-- Wege zwischen Wohnung und Betriebsstätte mit einem betrieblichen Fahrzeug (§ 4 Abs. 5 Satz 1 Nr. 6 EStG, docs/anlagen-arbeitsweg.md): je
-- Fahrzeug und Monat die einfache Strecke und die Tage. Das Fahrzeug ist eine Anlage, ein Leasingfahrzeug oder ein Fahrzeug des
-- Fahrtenbuchs, das zu keinem von beiden gehört.
CREATE TABLE openbuch_arbeitswege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid REFERENCES assets (id) ON DELETE CASCADE,
  leased_vehicle_id uuid REFERENCES leased_vehicles (id) ON DELETE CASCADE,
  vehicle_id uuid REFERENCES vehicles (id) ON DELETE CASCADE,
  monat date NOT NULL CHECK (EXTRACT(DAY FROM monat) = 1),
  km integer NOT NULL CHECK (km BETWEEN 1 AND 1000),
  tage integer NOT NULL CHECK (tage BETWEEN 0 AND 31),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_arbeitswege_fahrzeug CHECK (num_nonnulls(asset_id, leased_vehicle_id, vehicle_id) = 1),
  CONSTRAINT openbuch_arbeitswege_monat UNIQUE NULLS NOT DISTINCT (asset_id, leased_vehicle_id, vehicle_id, monat)
);
CREATE TRIGGER openbuch_arbeitswege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_arbeitswege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_arbeitswege_no_truncate BEFORE TRUNCATE ON openbuch_arbeitswege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Buchung eines Jahres mit allem, woraus sie gerechnet ist. Nur anhängen; ein Storno ist eine eigene Zeile mit umgekehrten Beträgen.
CREATE TABLE openbuch_arbeitsweg_jahre (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid REFERENCES assets (id),
  leased_vehicle_id uuid REFERENCES leased_vehicles (id),
  vehicle_id uuid REFERENCES vehicles (id),
  jahr smallint NOT NULL,
  methode text NOT NULL CHECK (methode IN ('listenpreis', 'kosten')),
  -- Monate mit Strecke und Tagen
  monate jsonb NOT NULL,
  -- Methode „listenpreis“: Entnahme eines Monats nach der 1-%-Regel
  entnahme_je_monat bigint,
  -- Nachgewiesene Kosten des Fahrzeugs im Jahr; bei „listenpreis“ nur für die Kostendeckelung
  gesamtkosten bigint CHECK (gesamtkosten >= 0),
  km_wege integer,
  km_gesamt integer,
  kosten bigint NOT NULL,
  pauschale bigint NOT NULL,
  abziehbar bigint NOT NULL,
  nicht_abziehbar bigint NOT NULL,
  entnahme_minderung bigint NOT NULL,
  journal_entry_id uuid NOT NULL UNIQUE REFERENCES journal_entries (id),
  reverses_id uuid UNIQUE REFERENCES openbuch_arbeitsweg_jahre (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_arbeitsweg_jahre_fahrzeug CHECK (num_nonnulls(asset_id, leased_vehicle_id, vehicle_id) = 1),
  CONSTRAINT openbuch_arbeitsweg_jahre_methode CHECK (
    CASE methode WHEN 'listenpreis' THEN entnahme_je_monat IS NOT NULL AND num_nonnulls(km_wege, km_gesamt) = 0
                 ELSE entnahme_je_monat IS NULL AND num_nonnulls(gesamtkosten, km_wege, km_gesamt) = 3 END
  ),
  CONSTRAINT openbuch_arbeitsweg_jahre_summe CHECK (kosten = abziehbar + nicht_abziehbar)
);
CREATE INDEX openbuch_arbeitsweg_jahre_jahr ON openbuch_arbeitsweg_jahre (jahr);
CREATE TRIGGER openbuch_arbeitsweg_jahre_append_only BEFORE UPDATE OR DELETE ON openbuch_arbeitsweg_jahre
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_arbeitsweg_jahre_audit AFTER INSERT ON openbuch_arbeitsweg_jahre
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_arbeitsweg_jahre_no_truncate BEFORE TRUNCATE ON openbuch_arbeitsweg_jahre
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
