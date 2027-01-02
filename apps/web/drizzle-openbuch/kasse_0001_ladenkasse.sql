-- Ladenkasse: Verkauf im Laden mit der zertifizierten TSE des Inhabers (§ 146a AO, KassenSichV, DSFinV-K 2.4).
-- Was verkauft ist, lässt sich nur noch ergänzen. Ein Beleg braucht die Signatur der TSE oder einen Ausfall, den ein
-- gescheiterter Aufruf belegt; beides prüft die Datenbank selbst.

-- Zugang, PIN und Schlüssel der TSE liegen verschlüsselt in ciphertext. Was die TSE über sich sagt, steht nach dem
-- Einrichten fest: Jeder Beleg verweist darauf.
CREATE TABLE openbuch_ladenkasse_tse (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  art text NOT NULL CHECK (art IN ('fiskaly', 'epson')),
  name text NOT NULL,
  -- Sagt der Anbieter bzw. die TSE, nie der Nutzer
  umgebung text CHECK (umgebung IN ('test', 'echt')),
  stand text NOT NULL DEFAULT 'angelegt' CHECK (stand IN ('angelegt', 'bereit', 'ausgemustert')),
  angaben jsonb NOT NULL DEFAULT '{}',
  ciphertext bytea NOT NULL,
  seriennummer text UNIQUE CHECK (seriennummer ~ '^[0-9a-f]{64}$'),
  schluessel text,
  algorithmus text,
  zeitformat text,
  zertifikat text NOT NULL DEFAULT '',
  zertifikat_bis date,
  bsi_id text NOT NULL DEFAULT '',
  in_betrieb_am date,
  geprueft_am timestamptz,
  fehler text NOT NULL DEFAULT '',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ladenkasse_tse_bereit CHECK (stand = 'angelegt'
    OR num_nulls(umgebung, seriennummer, schluessel, algorithmus, zeitformat, in_betrieb_am) = 0)
);

CREATE FUNCTION haben_openbuch_ladenkasse_tse_fest() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.stand = 'angelegt' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Die TSE % lässt sich nicht löschen', OLD.name USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.art, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.art, OLD.created_by, OLD.created_at)
     OR (OLD.stand <> 'angelegt' AND (NEW.umgebung, NEW.seriennummer, NEW.schluessel, NEW.algorithmus, NEW.zeitformat, NEW.zertifikat, NEW.in_betrieb_am)
         IS DISTINCT FROM (OLD.umgebung, OLD.seriennummer, OLD.schluessel, OLD.algorithmus, OLD.zeitformat, OLD.zertifikat, OLD.in_betrieb_am))
     OR NEW.angaben ->> 'tssId' IS DISTINCT FROM OLD.angaben ->> 'tssId'
     OR (OLD.stand <> 'angelegt' AND NEW.stand = 'angelegt') OR (OLD.stand = 'ausgemustert' AND NEW.stand <> 'ausgemustert') THEN
    RAISE EXCEPTION 'Die Angaben der TSE % stehen fest', OLD.name USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_tse_fest BEFORE UPDATE OR DELETE ON openbuch_ladenkasse_tse
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_tse_fest();

-- Jeder Versuch, eine TSE für eine Kasse signieren zu lassen, bevor diese damit verkauft. Ohne eine gelungene Prüfsignatur
-- gibt es keine Kasse an dieser TSE
CREATE TABLE openbuch_ladenkasse_tse_pruefungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tse_id uuid NOT NULL REFERENCES openbuch_ladenkasse_tse (id),
  -- Seriennummer der Kasse; die Kasse selbst entsteht erst danach
  kasse text NOT NULL,
  anlass text NOT NULL CHECK (anlass IN ('kasse', 'wechsel', 'zugang')),
  gelungen boolean NOT NULL,
  fehler text NOT NULL DEFAULT '',
  zeitpunkt timestamptz NOT NULL,
  transaktion bigint,
  zaehler bigint,
  zeit timestamptz,
  signatur text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ladenkasse_tse_pruefungen_gelungen CHECK (CASE
    WHEN gelungen THEN num_nulls(transaktion, zaehler, zeit, signatur) = 0 AND fehler = '' ELSE fehler <> '' END)
);
CREATE INDEX openbuch_ladenkasse_tse_pruefungen_tse ON openbuch_ladenkasse_tse_pruefungen (tse_id, kasse);

CREATE TABLE openbuch_ladenkassen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  -- Seriennummer des Aufzeichnungssystems, unter der die TSE die Kasse kennt; ohne „/“ und „_“ (DSFinV-K)
  seriennummer text NOT NULL UNIQUE CHECK (seriennummer ~ '^OB-[A-Z0-9]{8,27}$'),
  tse_id uuid NOT NULL REFERENCES openbuch_ladenkasse_tse (id),
  -- Kennung der Kasse bei dieser TSE; fiskaly vergibt jede nur einmal, eine neue TSE braucht also eine neue
  tse_kennung uuid NOT NULL,
  fusszeile text NOT NULL DEFAULT '',
  -- Anbieter des eigenen Kartenterminals; so heißen Kartenzahlungen auf dem Beleg und im Kassenbuch
  kartenanbieter text NOT NULL DEFAULT 'Karte' CHECK (btrim(kartenanbieter) <> ''),
  -- Angaben für die Mitteilung an das Finanzamt
  art text NOT NULL CHECK (art IN ('pc', 'tablet')),
  geraet text NOT NULL DEFAULT '',
  angeschafft_am date,
  in_betrieb_am date,
  ausser_betrieb_am date,
  ausser_betrieb_grund text NOT NULL DEFAULT '',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ladenkassen_ende CHECK (ausser_betrieb_am IS NULL OR (in_betrieb_am IS NOT NULL AND ausser_betrieb_am >= in_betrieb_am))
);
CREATE UNIQUE INDEX openbuch_ladenkassen_name ON openbuch_ladenkassen (lower(name));
CREATE INDEX openbuch_ladenkassen_tse ON openbuch_ladenkassen (tse_id);

-- Ein Kassentag je Abschluss. Firma, Kasse und TSE sind für ihn eingefroren (DSFinV-K, Tz. 3.2)
CREATE TABLE openbuch_ladenkasse_tage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kasse_id uuid NOT NULL REFERENCES openbuch_ladenkassen (id),
  z_nummer integer NOT NULL CHECK (z_nummer > 0),
  tag date NOT NULL,
  begonnen_am timestamptz NOT NULL,
  -- Bargeld laut letztem Abschluss
  anfangsbestand bigint NOT NULL,
  stammdaten jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kasse_id, z_nummer)
);
CREATE INDEX openbuch_ladenkasse_tage_tag ON openbuch_ladenkasse_tage (kasse_id, tag);

CREATE TABLE openbuch_ladenkasse_abschluesse (
  tag_id uuid PRIMARY KEY REFERENCES openbuch_ladenkasse_tage (id),
  erstellt_am timestamptz NOT NULL,
  erster integer,
  letzter integer,
  -- Bargeld laut Kasse und gezählt; gezählt ist auch der Anfang des nächsten Tages
  bestand bigint NOT NULL,
  gezaehlt bigint CHECK (gezaehlt >= 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Jeder Vorgang beginnt hier, auch einer, der abgebrochen wird. Seine Nummer ist die Nummer des Belegs
CREATE TABLE openbuch_ladenkasse_vorgaenge (
  id uuid PRIMARY KEY,
  kasse_id uuid NOT NULL REFERENCES openbuch_ladenkassen (id),
  tag_id uuid NOT NULL REFERENCES openbuch_ladenkasse_tage (id),
  tse_id uuid NOT NULL REFERENCES openbuch_ladenkasse_tse (id),
  -- Kennung des Vorgangs bei der TSE. Die id kommt vom Bildschirm und geht dort nie hin
  tse_kennung uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  nummer integer NOT NULL CHECK (nummer > 0),
  art text NOT NULL CHECK (art IN ('verkauf', 'storno', 'rechnung', 'bewegung', 'differenz')),
  begonnen_am timestamptz NOT NULL,
  bediener_id text NOT NULL,
  bediener text NOT NULL,
  storniert_id uuid UNIQUE,
  rechnung_id uuid REFERENCES invoices (id),
  notiz text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kasse_id, nummer),
  CONSTRAINT openbuch_ladenkasse_vorgaenge_storno CHECK ((art = 'storno') = (storniert_id IS NOT NULL)),
  CONSTRAINT openbuch_ladenkasse_vorgaenge_rechnung CHECK (rechnung_id IS NULL OR art IN ('rechnung', 'storno'))
);
CREATE INDEX openbuch_ladenkasse_vorgaenge_tag ON openbuch_ladenkasse_vorgaenge (tag_id);
CREATE INDEX openbuch_ladenkasse_vorgaenge_rechnung_id ON openbuch_ladenkasse_vorgaenge (rechnung_id);

-- Jeder Aufruf der TSE zu einem Vorgang mit ihrer Antwort; auch der gescheiterte
CREATE TABLE openbuch_ladenkasse_tse_schritte (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vorgang_id uuid NOT NULL REFERENCES openbuch_ladenkasse_vorgaenge (id),
  tse_id uuid NOT NULL REFERENCES openbuch_ladenkasse_tse (id),
  -- Kennung der Transaktion bei der TSE. Die erste ist die des Vorgangs; ist sie dort verbraucht, bekommt er eine neue
  kennung uuid NOT NULL,
  schritt text NOT NULL CHECK (schritt IN ('start', 'ende')),
  gelungen boolean NOT NULL,
  -- Die TSE lief, nahm aber die Anfrage nicht an (Zugang, PIN, Kennung): kein Ausfall, die Kasse verkauft so nicht
  abgelehnt boolean NOT NULL DEFAULT false CHECK (NOT (gelungen AND abgelehnt)),
  -- Diese Transaktion endet nicht mehr mit unserer Signatur, etwa weil jemand sie bei fiskaly abgebrochen hat
  verbraucht boolean NOT NULL DEFAULT false CHECK (NOT (gelungen AND verbraucht)),
  begonnen_am timestamptz NOT NULL,
  beendet_am timestamptz NOT NULL,
  transaktion bigint,
  zeit timestamptz,
  startzeit timestamptz,
  zaehler bigint,
  signatur text,
  vorgangsdaten text,
  fehler text NOT NULL DEFAULT '',
  antwort jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ladenkasse_tse_schritte_gelungen CHECK (CASE
    WHEN NOT gelungen THEN fehler <> '' AND signatur IS NULL
    WHEN schritt = 'start' THEN num_nulls(transaktion, zeit) = 0
    ELSE num_nulls(transaktion, zeit, startzeit, zaehler, signatur, vorgangsdaten) = 0 AND signatur <> '' END)
);
CREATE UNIQUE INDEX openbuch_ladenkasse_tse_schritte_einmal ON openbuch_ladenkasse_tse_schritte (kennung, schritt) WHERE gelungen;
CREATE UNIQUE INDEX openbuch_ladenkasse_tse_schritte_ende ON openbuch_ladenkasse_tse_schritte (vorgang_id) WHERE gelungen AND schritt = 'ende';
CREATE INDEX openbuch_ladenkasse_tse_schritte_vorgang ON openbuch_ladenkasse_tse_schritte (vorgang_id);
CREATE INDEX openbuch_ladenkasse_tse_schritte_tse ON openbuch_ladenkasse_tse_schritte (tse_id, zeit);
-- Lücken in den Nummern der TSE und Zeiten, die zu weit auseinanderliegen (pruefung/tse-abgleich.ts)
CREATE INDEX openbuch_ladenkasse_tse_schritte_nummern ON openbuch_ladenkasse_tse_schritte (tse_id, transaktion) INCLUDE (zeit);
CREATE INDEX openbuch_ladenkasse_tse_schritte_uhr ON openbuch_ladenkasse_tse_schritte (tse_id) WHERE abs(extract(epoch FROM beendet_am - zeit)) > 300;

CREATE TABLE openbuch_ladenkasse_positionen (
  id uuid PRIMARY KEY,
  vorgang_id uuid NOT NULL REFERENCES openbuch_ladenkasse_vorgaenge (id),
  zeile integer NOT NULL CHECK (zeile > 0),
  gv_typ text NOT NULL CHECK (gv_typ IN ('Umsatz', 'Privateinlage', 'Privatentnahme', 'Geldtransit', 'DifferenzSollIst', 'Forderungsaufloesung', 'Auszahlung')),
  gv_name text NOT NULL DEFAULT '',
  artikel_id uuid,
  artikelnummer text NOT NULL DEFAULT '',
  gtin text NOT NULL DEFAULT '',
  text text NOT NULL CHECK (btrim(text) <> ''),
  einheit text NOT NULL,
  menge bigint NOT NULL CHECK (menge <> 0),
  einzelpreis bigint NOT NULL,
  betrag bigint NOT NULL,
  steuer text NOT NULL CHECK (steuer IN ('voll', 'ermaessigt', 'nullsatz', 'steuerfrei', 'kleinunternehmer', 'nicht_steuerbar')),
  erfasst_am timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vorgang_id, zeile)
);

-- Vor dem Bezahlen gestrichene Zeile; in der DSFinV-K P_STORNO
CREATE TABLE openbuch_ladenkasse_streichungen (
  position_id uuid PRIMARY KEY REFERENCES openbuch_ladenkasse_positionen (id),
  gestrichen_am timestamptz NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Steht vor dem letzten Aufruf der TSE fest. Nach einem Absturz signiert die Kasse genau das noch einmal
CREATE TABLE openbuch_ladenkasse_zahlversuche (
  vorgang_id uuid PRIMARY KEY REFERENCES openbuch_ladenkasse_vorgaenge (id),
  ergebnis text NOT NULL CHECK (ergebnis IN ('beleg', 'abbruch')),
  summe bigint NOT NULL,
  gegeben bigint,
  zahlungen jsonb NOT NULL,
  -- Warum eine Kartenzahlung nicht über das verbundene Gerät lief; sonst leer
  ohne_geraet text NOT NULL DEFAULT '',
  vorgangsdaten text NOT NULL,
  beendet_am timestamptz NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE openbuch_ladenkasse_ausfaelle (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tse_id uuid NOT NULL REFERENCES openbuch_ladenkasse_tse (id),
  schritt_id uuid NOT NULL UNIQUE REFERENCES openbuch_ladenkasse_tse_schritte (id),
  beginn timestamptz NOT NULL,
  grund text NOT NULL CHECK (btrim(grund) <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_ladenkasse_ausfaelle_tse ON openbuch_ladenkasse_ausfaelle (tse_id, beginn);

CREATE TABLE openbuch_ladenkasse_ausfall_enden (
  ausfall_id uuid PRIMARY KEY REFERENCES openbuch_ladenkasse_ausfaelle (id),
  schritt_id uuid NOT NULL REFERENCES openbuch_ladenkasse_tse_schritte (id),
  ende timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE openbuch_ladenkasse_bons (
  vorgang_id uuid PRIMARY KEY REFERENCES openbuch_ladenkasse_vorgaenge (id),
  ergebnis text NOT NULL CHECK (ergebnis IN ('beleg', 'abbruch')),
  beendet_am timestamptz NOT NULL,
  summe bigint NOT NULL,
  gegeben bigint,
  vorgangsdaten text NOT NULL,
  -- Genau eins von beiden: die Signatur, die OpenBuch nachgerechnet hat, oder der Ausfall
  schritt_id uuid UNIQUE REFERENCES openbuch_ladenkasse_tse_schritte (id),
  ausfall_id uuid REFERENCES openbuch_ladenkasse_ausfaelle (id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ladenkasse_bons_tse CHECK (num_nonnulls(schritt_id, ausfall_id) = 1),
  CONSTRAINT openbuch_ladenkasse_bons_abbruch CHECK (ergebnis = 'beleg' OR summe = 0)
);
ALTER TABLE openbuch_ladenkasse_vorgaenge ADD CONSTRAINT openbuch_ladenkasse_vorgaenge_storniert_fk
  FOREIGN KEY (storniert_id) REFERENCES openbuch_ladenkasse_bons (vorgang_id);

CREATE TABLE openbuch_ladenkasse_bon_steuern (
  vorgang_id uuid NOT NULL REFERENCES openbuch_ladenkasse_bons (vorgang_id),
  steuer text NOT NULL,
  brutto bigint NOT NULL,
  netto bigint NOT NULL,
  ust bigint NOT NULL,
  PRIMARY KEY (vorgang_id, steuer),
  CONSTRAINT openbuch_ladenkasse_bon_steuern_netto CHECK (brutto = netto + ust)
);

CREATE TABLE openbuch_ladenkasse_bon_zahlungen (
  vorgang_id uuid NOT NULL REFERENCES openbuch_ladenkasse_bons (vorgang_id),
  zeile integer NOT NULL,
  art text NOT NULL CHECK (art IN ('Bar', 'Unbar')),
  name text NOT NULL,
  betrag bigint NOT NULL,
  PRIMARY KEY (vorgang_id, zeile)
);

-- Was ein Abschluss oder eine bar bezahlte Rechnung im Kassenbuch ergibt
CREATE TABLE openbuch_ladenkasse_buchungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tag_id uuid REFERENCES openbuch_ladenkasse_abschluesse (tag_id),
  vorgang_id uuid REFERENCES openbuch_ladenkasse_bons (vorgang_id),
  tageseinnahme_id uuid REFERENCES openbuch_tageseinnahmen (id),
  cash_entry_id uuid REFERENCES cash_entries (id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ladenkasse_buchungen_art CHECK (
    (num_nonnulls(tag_id, tageseinnahme_id) = 2 AND num_nonnulls(vorgang_id, cash_entry_id) = 0)
    OR (num_nonnulls(tag_id, tageseinnahme_id) = 0 AND num_nonnulls(vorgang_id, cash_entry_id) = 2))
);
CREATE INDEX openbuch_ladenkasse_buchungen_tag ON openbuch_ladenkasse_buchungen (tag_id);
CREATE INDEX openbuch_ladenkasse_buchungen_vorgang ON openbuch_ladenkasse_buchungen (vorgang_id);
CREATE INDEX openbuch_ladenkasse_buchungen_zeile ON openbuch_ladenkasse_buchungen (cash_entry_id);

-- Export der TSE (TAR), von selbst in der Nacht oder von Hand
CREATE TABLE openbuch_ladenkasse_sicherungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tse_id uuid NOT NULL REFERENCES openbuch_ladenkasse_tse (id),
  filename text NOT NULL,
  sha256 text NOT NULL,
  size bigint NOT NULL,
  -- Signaturzähler der ersten und letzten Aufzeichnung darin; die nächste Sicherung macht dahinter weiter
  von bigint NOT NULL,
  bis bigint NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_ladenkasse_sicherungen_bereich CHECK (von >= 0 AND bis >= von),
  CONSTRAINT openbuch_ladenkasse_sicherungen_einmal UNIQUE (tse_id, bis)
);

-- Was der Inhaber dem Finanzamt über Mein ELSTER mitgeteilt hat
CREATE TABLE openbuch_ladenkasse_mitteilungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kasse_id uuid NOT NULL REFERENCES openbuch_ladenkassen (id),
  anlass text NOT NULL CHECK (anlass IN ('inbetriebnahme', 'aenderung', 'ausserbetriebnahme')),
  mitgeteilt_am date NOT NULL,
  angaben jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX openbuch_ladenkasse_mitteilungen_kasse ON openbuch_ladenkasse_mitteilungen (kasse_id);

-- Artikel mit eigener Taste auf dem Bildschirm
CREATE TABLE openbuch_ladenkasse_tasten (
  article_id uuid PRIMARY KEY REFERENCES articles (id) ON DELETE CASCADE,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Regeln ──────────────────────────────────────────────────────────────────

-- Eine Kasse gibt es nur mit fertig eingerichteter TSE, die für sie schon signiert hat. Seriennummer und die Frage „Test oder echt“ stehen fest
CREATE FUNCTION haben_openbuch_ladenkasse_fest() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE neu openbuch_ladenkasse_tse; alt openbuch_ladenkasse_tse;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Die Kasse % lässt sich nicht löschen', OLD.name USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO neu FROM openbuch_ladenkasse_tse WHERE id = NEW.tse_id;
  IF TG_OP = 'INSERT' OR NEW.tse_id <> OLD.tse_id THEN
    IF neu.stand IS DISTINCT FROM 'bereit' THEN RAISE EXCEPTION 'Die Kasse % hat keine eingerichtete TSE', NEW.name USING ERRCODE = 'check_violation'; END IF;
    IF NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_tse_pruefungen p WHERE p.tse_id = NEW.tse_id AND p.kasse = NEW.seriennummer AND p.gelungen) THEN
      RAISE EXCEPTION 'Die TSE hat für die Kasse % noch nichts signiert', NEW.name USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  IF (NEW.id, NEW.seriennummer, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.seriennummer, OLD.created_by, OLD.created_at)
     OR (OLD.in_betrieb_am IS NOT NULL AND NEW.in_betrieb_am IS DISTINCT FROM OLD.in_betrieb_am)
     OR (OLD.ausser_betrieb_am IS NOT NULL AND NEW.ausser_betrieb_am IS DISTINCT FROM OLD.ausser_betrieb_am) THEN
    RAISE EXCEPTION 'Seriennummer und Betrieb der Kasse % stehen fest', OLD.name USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tse_id <> OLD.tse_id OR NEW.ausser_betrieb_am IS DISTINCT FROM OLD.ausser_betrieb_am THEN
    SELECT * INTO alt FROM openbuch_ladenkasse_tse WHERE id = OLD.tse_id;
    IF alt.umgebung <> neu.umgebung THEN RAISE EXCEPTION 'Aus einer Testkasse wird keine echte Kasse und umgekehrt' USING ERRCODE = 'check_violation'; END IF;
    IF EXISTS (SELECT 1 FROM openbuch_ladenkasse_tage t WHERE t.kasse_id = OLD.id
               AND NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_abschluesse a WHERE a.tag_id = t.id)) THEN
      RAISE EXCEPTION 'Die Kasse % hat noch einen offenen Tag', OLD.name USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkassen_fest BEFORE INSERT OR UPDATE OR DELETE ON openbuch_ladenkassen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_fest();

-- Nummern ohne Lücke, ein Tag nach dem anderen, ein Vorgang nach dem anderen
CREATE FUNCTION haben_openbuch_ladenkasse_folge() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE kasse openbuch_ladenkassen; letzte integer;
BEGIN
  IF TG_TABLE_NAME = 'openbuch_ladenkasse_abschluesse' THEN
    IF EXISTS (SELECT 1 FROM openbuch_ladenkasse_vorgaenge v WHERE v.tag_id = NEW.tag_id
               AND NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_bons b WHERE b.vorgang_id = v.id)) THEN
      RAISE EXCEPTION 'Ein Vorgang an der Kasse ist noch offen' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO kasse FROM openbuch_ladenkassen WHERE id = NEW.kasse_id FOR UPDATE;
  IF kasse.ausser_betrieb_am IS NOT NULL THEN RAISE EXCEPTION 'Die Kasse % ist außer Betrieb', kasse.name USING ERRCODE = 'check_violation'; END IF;
  IF TG_TABLE_NAME = 'openbuch_ladenkasse_tage' THEN
    SELECT coalesce(max(z_nummer), 0) INTO letzte FROM openbuch_ladenkasse_tage WHERE kasse_id = NEW.kasse_id;
    IF NEW.z_nummer <> letzte + 1 THEN RAISE EXCEPTION 'Nummer des Abschlusses: erwartet %, nicht %', letzte + 1, NEW.z_nummer USING ERRCODE = 'check_violation'; END IF;
    IF EXISTS (SELECT 1 FROM openbuch_ladenkasse_tage t WHERE t.kasse_id = NEW.kasse_id
               AND NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_abschluesse a WHERE a.tag_id = t.id)) THEN
      RAISE EXCEPTION 'Der vorige Tag der Kasse % ist noch nicht abgeschlossen', kasse.name USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT coalesce(max(nummer), 0) INTO letzte FROM openbuch_ladenkasse_vorgaenge WHERE kasse_id = NEW.kasse_id;
  IF NEW.nummer <> letzte + 1 THEN RAISE EXCEPTION 'Nummer des Belegs: erwartet %, nicht %', letzte + 1, NEW.nummer USING ERRCODE = 'check_violation'; END IF;
  IF NEW.tse_id <> kasse.tse_id THEN RAISE EXCEPTION 'Die Kasse % gehört zu einer anderen TSE', kasse.name USING ERRCODE = 'check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_tage t WHERE t.id = NEW.tag_id AND t.kasse_id = NEW.kasse_id)
     OR EXISTS (SELECT 1 FROM openbuch_ladenkasse_abschluesse a WHERE a.tag_id = NEW.tag_id) THEN
    RAISE EXCEPTION 'Der Tag der Kasse % ist abgeschlossen', kasse.name USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM openbuch_ladenkasse_vorgaenge v WHERE v.kasse_id = NEW.kasse_id
             AND NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_bons b WHERE b.vorgang_id = v.id)) THEN
    RAISE EXCEPTION 'An der Kasse % ist noch ein Vorgang offen', kasse.name USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_tage_folge BEFORE INSERT ON openbuch_ladenkasse_tage
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_folge();
CREATE TRIGGER openbuch_ladenkasse_vorgaenge_folge BEFORE INSERT ON openbuch_ladenkasse_vorgaenge
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_folge();
CREATE TRIGGER openbuch_ladenkasse_abschluesse_folge BEFORE INSERT ON openbuch_ladenkasse_abschluesse
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_folge();

-- Sobald bezahlt oder abgebrochen ist, kommt nichts mehr dazu und nichts mehr weg
CREATE FUNCTION haben_openbuch_ladenkasse_offen() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE vorgang uuid;
BEGIN
  IF TG_TABLE_NAME = 'openbuch_ladenkasse_streichungen' THEN
    SELECT vorgang_id INTO vorgang FROM openbuch_ladenkasse_positionen WHERE id = NEW.position_id;
  ELSE
    vorgang := NEW.vorgang_id;
  END IF;
  PERFORM 1 FROM openbuch_ladenkasse_vorgaenge WHERE id = vorgang FOR UPDATE;
  IF EXISTS (SELECT 1 FROM openbuch_ladenkasse_zahlversuche WHERE vorgang_id = vorgang) THEN
    RAISE EXCEPTION 'Der Vorgang ist schon bezahlt oder abgebrochen' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_positionen_offen BEFORE INSERT ON openbuch_ladenkasse_positionen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_offen();
CREATE TRIGGER openbuch_ladenkasse_streichungen_offen BEFORE INSERT ON openbuch_ladenkasse_streichungen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_offen();

-- Ein Ausfall beginnt mit einem gescheiterten und endet mit einem gelungenen Aufruf derselben TSE, nie von Hand. Hat die TSE
-- nur die Anfrage abgelehnt, ist das keiner; so endet nur der letzte Vorgang an einer TSE, deren Kasse schon an einer anderen signiert
CREATE FUNCTION haben_openbuch_ladenkasse_ausfall() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s openbuch_ladenkasse_tse_schritte; tse uuid;
BEGIN
  SELECT * INTO s FROM openbuch_ladenkasse_tse_schritte WHERE id = NEW.schritt_id;
  IF TG_TABLE_NAME = 'openbuch_ladenkasse_ausfaelle' THEN
    tse := NEW.tse_id;
  ELSE
    SELECT tse_id INTO tse FROM openbuch_ladenkasse_ausfaelle WHERE id = NEW.ausfall_id;
  END IF;
  IF s.tse_id <> tse OR s.gelungen = (TG_TABLE_NAME = 'openbuch_ladenkasse_ausfaelle') THEN
    RAISE EXCEPTION 'Den Ausfall der TSE belegt kein Aufruf' USING ERRCODE = 'check_violation';
  END IF;
  IF s.abgelehnt AND NOT EXISTS (
    SELECT 1 FROM openbuch_ladenkasse_vorgaenge v JOIN openbuch_ladenkassen k ON k.id = v.kasse_id
      JOIN openbuch_ladenkasse_tse_pruefungen p ON p.kasse = k.seriennummer AND p.tse_id <> v.tse_id AND p.gelungen AND p.anlass = 'wechsel'
    WHERE v.id = s.vorgang_id AND p.created_at >= v.created_at
  ) THEN
    RAISE EXCEPTION 'Die TSE hat eine Anfrage abgelehnt, ausgefallen ist sie nicht' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_ausfaelle_beleg BEFORE INSERT ON openbuch_ladenkasse_ausfaelle
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_ausfall();
CREATE TRIGGER openbuch_ladenkasse_ausfall_enden_beleg BEFORE INSERT ON openbuch_ladenkasse_ausfall_enden
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_ausfall();

-- Kein Beleg ohne Signatur: entweder die zu genau diesem Vorgang und diesem Inhalt oder ein Ausfall, bei dem die TSE auch
-- für diesen Vorgang gefragt war und nicht geantwortet hat
CREATE FUNCTION haben_openbuch_ladenkasse_bon() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v openbuch_ladenkasse_vorgaenge; z openbuch_ladenkasse_zahlversuche; s openbuch_ladenkasse_tse_schritte;
BEGIN
  SELECT * INTO v FROM openbuch_ladenkasse_vorgaenge WHERE id = NEW.vorgang_id;
  SELECT * INTO z FROM openbuch_ladenkasse_zahlversuche WHERE vorgang_id = NEW.vorgang_id;
  IF z.vorgang_id IS NULL OR (z.ergebnis, z.summe, z.vorgangsdaten) IS DISTINCT FROM (NEW.ergebnis, NEW.summe, NEW.vorgangsdaten) THEN
    RAISE EXCEPTION 'Beleg % passt nicht zu dem, was bezahlt wurde', v.nummer USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.schritt_id IS NOT NULL THEN
    SELECT * INTO s FROM openbuch_ladenkasse_tse_schritte WHERE id = NEW.schritt_id;
    IF NOT s.gelungen OR s.schritt <> 'ende' OR s.vorgang_id <> NEW.vorgang_id OR s.tse_id <> v.tse_id OR s.vorgangsdaten <> NEW.vorgangsdaten THEN
      RAISE EXCEPTION 'Beleg % hat keine Signatur der TSE', v.nummer USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_ausfaelle a WHERE a.id = NEW.ausfall_id AND a.tse_id = v.tse_id)
     OR NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_tse_schritte t WHERE t.vorgang_id = NEW.vorgang_id AND NOT t.gelungen)
     OR EXISTS (SELECT 1 FROM openbuch_ladenkasse_tse_schritte t WHERE t.vorgang_id = NEW.vorgang_id AND t.gelungen AND t.schritt = 'ende') THEN
    RAISE EXCEPTION 'Beleg % hat weder eine Signatur noch einen belegten Ausfall der TSE', v.nummer USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_bons_signatur BEFORE INSERT ON openbuch_ladenkasse_bons
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_bon();

-- Steuern, Zahlungen und verkaufte Zeilen ergeben die Summe des Belegs; am Ende der Transaktion, wenn alles dasteht
CREATE FUNCTION haben_openbuch_ladenkasse_summe() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE b openbuch_ladenkasse_bons; steuern bigint; zahlungen bigint; zeilen bigint;
BEGIN
  SELECT * INTO b FROM openbuch_ladenkasse_bons WHERE vorgang_id = NEW.vorgang_id;
  SELECT coalesce(sum(brutto), 0) INTO steuern FROM openbuch_ladenkasse_bon_steuern WHERE vorgang_id = b.vorgang_id;
  SELECT coalesce(sum(betrag), 0) INTO zahlungen FROM openbuch_ladenkasse_bon_zahlungen WHERE vorgang_id = b.vorgang_id;
  SELECT coalesce(sum(betrag), 0) INTO zeilen FROM openbuch_ladenkasse_positionen p WHERE p.vorgang_id = b.vorgang_id AND b.ergebnis = 'beleg'
    AND NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_streichungen s WHERE s.position_id = p.id);
  IF steuern <> b.summe OR zahlungen <> b.summe OR zeilen <> b.summe THEN
    RAISE EXCEPTION 'Der Beleg geht nicht auf: Summe %, Steuern %, Zahlungen %, Zeilen %', b.summe, steuern, zahlungen, zeilen USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER openbuch_ladenkasse_bons_summe AFTER INSERT ON openbuch_ladenkasse_bons
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_summe();
CREATE CONSTRAINT TRIGGER openbuch_ladenkasse_bon_steuern_summe AFTER INSERT ON openbuch_ladenkasse_bon_steuern
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_summe();
CREATE CONSTRAINT TRIGGER openbuch_ladenkasse_bon_zahlungen_summe AFTER INSERT ON openbuch_ladenkasse_bon_zahlungen
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_summe();

-- Testverkäufe kommen nie in die Bücher
CREATE FUNCTION haben_openbuch_ladenkasse_nur_echt() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM openbuch_ladenkasse_tage t JOIN openbuch_ladenkassen k ON k.id = t.kasse_id JOIN openbuch_ladenkasse_tse s ON s.id = k.tse_id
    WHERE s.umgebung = 'echt' AND t.id = coalesce(NEW.tag_id, (SELECT v.tag_id FROM openbuch_ladenkasse_vorgaenge v WHERE v.id = NEW.vorgang_id))
  ) THEN
    RAISE EXCEPTION 'Eine Testkasse bucht nichts' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_buchungen_nur_echt BEFORE INSERT ON openbuch_ladenkasse_buchungen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_nur_echt();

-- Mit einer echten Kasse in Betrieb gibt es kein Bargeld von Kunden mehr an ihr vorbei, auch nicht rückdatiert. Es bleiben:
-- der Abschluss einer anderen Kasse (Z-Bon mit Name und Nummer), was die Ladenkasse selbst bucht, und Bargeld aus der Zeit
-- davor, wenn jemand aufschreibt, warum es erst jetzt kommt. Beides zeigt „Für das Finanzamt“. Stornos gehen immer
CREATE TABLE openbuch_ladenkasse_nachtraege (
  cash_entry_id uuid PRIMARY KEY REFERENCES cash_entries (id),
  grund text NOT NULL CHECK (length(btrim(grund)) >= 3),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION haben_openbuch_ladenkasse_in_betrieb(am date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM openbuch_ladenkassen k JOIN openbuch_ladenkasse_tse s ON s.id = k.tse_id
                 WHERE s.umgebung = 'echt' AND am >= k.in_betrieb_am AND (k.ausser_betrieb_am IS NULL OR am <= k.ausser_betrieb_am));
$$;
-- Auch für einen Tag vor der Inbetriebnahme, solange die Kasse heute läuft
CREATE FUNCTION haben_openbuch_ladenkasse_pflichtig(am date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT haben_openbuch_ladenkasse_in_betrieb(am) OR EXISTS (SELECT 1 FROM openbuch_ladenkassen k JOIN openbuch_ladenkasse_tse s ON s.id = k.tse_id
                 WHERE s.umgebung = 'echt' AND k.in_betrieb_am IS NOT NULL AND k.ausser_betrieb_am IS NULL);
$$;
CREATE FUNCTION haben_openbuch_ladenkasse_pflicht() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM openbuch_ladenkasse_buchungen b WHERE b.cash_entry_id = NEW.id)
     OR (haben_openbuch_ladenkasse_in_betrieb(NEW.date)
         AND EXISTS (SELECT 1 FROM openbuch_tageseinnahme_zeilen z JOIN openbuch_tageseinnahmen t ON t.id = z.tageseinnahme_id
                     WHERE z.cash_entry_id = NEW.id AND t.z_nummer IS NOT NULL AND btrim(t.kasse) <> ''))
     OR (NOT haben_openbuch_ladenkasse_in_betrieb(NEW.date) AND EXISTS (SELECT 1 FROM openbuch_ladenkasse_nachtraege n WHERE n.cash_entry_id = NEW.id)) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'Bargeld von Kunden geht über die Ladenkasse, damit die TSE den Verkauf aufzeichnet' USING ERRCODE = 'check_violation';
END;
$$;
-- Ohne echte Kasse merkt sich die Transaktion nichts bis zu ihrem Ende
CREATE CONSTRAINT TRIGGER openbuch_ladenkasse_pflicht AFTER INSERT ON cash_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.reverses_id IS NULL AND NEW.amount > 0 AND NEW.kind IN ('einnahme', 'rechnung', 'import') AND haben_openbuch_ladenkasse_pflichtig(NEW.date))
  EXECUTE FUNCTION haben_openbuch_ladenkasse_pflicht();

-- ─── Artikel mit 0 % ─────────────────────────────────────────────────────────

-- Nullsteuersatz (§ 12 Abs. 3 UStG) oder Steuerbefreiung (§ 4 UStG): Die DSFinV-K trennt beides (Anlage 2, Schlüssel 8 und 6).
-- Leer bei vorhandenen Artikeln, die Ladenkasse verkauft sie erst mit der Angabe
ALTER TABLE articles ADD COLUMN zero_tax text CHECK (zero_tax IN ('nullsatz', 'steuerfrei'));

-- ─── Menü ────────────────────────────────────────────────────────────────────

-- Eine Firma von vor diesem Stand bekommt keinen neuen Menüpunkt: Die Zeile heißt „nie gefragt“ und geht, sobald jemand unter
-- Einstellungen › Bereiche speichert. An der Einrichtung selbst ändert die Migration nichts
CREATE TABLE openbuch_ladenkasse_menue (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO openbuch_ladenkasse_menue (id) SELECT 1 FROM company WHERE firmendaten_gespeichert_at IS NOT NULL OR btrim(name) <> '';

-- ─── Nur anhängen, alles im Protokoll ────────────────────────────────────────

DO $$
DECLARE tabelle text;
BEGIN
  FOREACH tabelle IN ARRAY ARRAY['tse', 'tasten', 'menue'] LOOP
    tabelle := 'openbuch_ladenkasse_' || tabelle;
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate()', tabelle || '_no_truncate', tabelle);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION haben_audit()', tabelle || '_audit', tabelle);
  END LOOP;
  FOREACH tabelle IN ARRAY ARRAY['tage', 'abschluesse', 'vorgaenge', 'tse_schritte', 'positionen', 'streichungen', 'zahlversuche', 'ausfaelle', 'ausfall_enden',
                                 'bons', 'bon_steuern', 'bon_zahlungen', 'buchungen', 'sicherungen', 'mitteilungen', 'tse_pruefungen', 'nachtraege'] LOOP
    tabelle := 'openbuch_ladenkasse_' || tabelle;
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION haben_append_only()', tabelle || '_append_only', tabelle);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate()', tabelle || '_no_truncate', tabelle);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON %I FOR EACH ROW EXECUTE FUNCTION haben_audit()', tabelle || '_audit', tabelle);
  END LOOP;
END;
$$;
CREATE TRIGGER openbuch_ladenkassen_no_truncate BEFORE TRUNCATE ON openbuch_ladenkassen FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_ladenkassen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_ladenkassen FOR EACH ROW EXECUTE FUNCTION haben_audit();
