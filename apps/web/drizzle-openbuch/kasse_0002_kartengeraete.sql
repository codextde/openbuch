-- Kartengeräte, die die Ladenkasse über das Konto des Inhabers bei SumUp oder Stripe anspricht. Ein Verkauf gilt erst als mit
-- Karte bezahlt, wenn der Anbieter die Zahlung bestätigt; bis dahin ändert sich an ihm nichts.

-- Der Schlüssel liegt verschlüsselt in ciphertext und verschwindet beim Trennen. Die Zeile bleibt, Zahlungen verweisen darauf
CREATE TABLE openbuch_ladenkasse_kartengeraete (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kasse_id uuid NOT NULL REFERENCES openbuch_ladenkassen (id),
  anbieter text NOT NULL CHECK (anbieter IN ('sumup', 'stripe')),
  -- Sagt der Anbieter, nie der Nutzer
  umgebung text NOT NULL CHECK (umgebung IN ('test', 'echt')),
  name text NOT NULL CHECK (btrim(name) <> ''),
  -- Händlernummer bei SumUp; Stripe braucht keine
  haendler text NOT NULL DEFAULT '',
  geraet text NOT NULL CHECK (btrim(geraet) <> ''),
  ciphertext bytea,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  getrennt_am timestamptz,
  CONSTRAINT openbuch_ladenkasse_kartengeraete_schluessel CHECK ((getrennt_am IS NULL) = (ciphertext IS NOT NULL))
);
CREATE UNIQUE INDEX openbuch_ladenkasse_kartengeraete_eins ON openbuch_ladenkasse_kartengeraete (kasse_id) WHERE getrennt_am IS NULL;

CREATE TABLE openbuch_ladenkasse_kartenzahlungen (
  -- Kennung vom Bildschirm; noch einmal geschickt belastet sie die Karte nicht noch einmal
  id uuid PRIMARY KEY,
  vorgang_id uuid NOT NULL REFERENCES openbuch_ladenkasse_vorgaenge (id),
  geraet_id uuid NOT NULL REFERENCES openbuch_ladenkasse_kartengeraete (id),
  betrag bigint NOT NULL CHECK (betrag > 0),
  stand text NOT NULL DEFAULT 'laeuft' CHECK (stand IN ('laeuft', 'bezahlt', 'gescheitert')),
  -- Kennung der Zahlung beim Anbieter; null, solange er nicht geantwortet hat
  kennung text,
  grund text NOT NULL DEFAULT '',
  -- Wer am Gerät nachgesehen und entschieden hat, weil der Anbieter nichts sagt; sonst null
  entschieden_von text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  beendet_am timestamptz,
  CONSTRAINT openbuch_ladenkasse_kartenzahlungen_ende CHECK ((stand = 'laeuft') = (beendet_am IS NULL))
);
CREATE UNIQUE INDEX openbuch_ladenkasse_kartenzahlungen_eine ON openbuch_ladenkasse_kartenzahlungen (vorgang_id) WHERE stand <> 'gescheitert';
CREATE INDEX openbuch_ladenkasse_kartenzahlungen_vorgang ON openbuch_ladenkasse_kartenzahlungen (vorgang_id);
CREATE INDEX openbuch_ladenkasse_kartenzahlungen_geraet ON openbuch_ladenkasse_kartenzahlungen (geraet_id);

CREATE FUNCTION haben_openbuch_ladenkasse_kartengeraet() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Das Kartengerät % lässt sich nur trennen', OLD.name USING ERRCODE = 'check_violation'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.umgebung IS DISTINCT FROM (SELECT t.umgebung FROM openbuch_ladenkassen k JOIN openbuch_ladenkasse_tse t ON t.id = k.tse_id WHERE k.id = NEW.kasse_id) THEN
      RAISE EXCEPTION 'Eine Testkasse belastet keine echte Karte, und eine echte Kasse nimmt kein Testgerät' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.getrennt_am IS NOT NULL OR (NEW.id, NEW.kasse_id, NEW.anbieter, NEW.umgebung, NEW.haendler, NEW.geraet, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.kasse_id, OLD.anbieter, OLD.umgebung, OLD.haendler, OLD.geraet, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Die Angaben zum Kartengerät % stehen fest', OLD.name USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.getrennt_am IS NOT NULL AND EXISTS (SELECT 1 FROM openbuch_ladenkasse_kartenzahlungen z WHERE z.geraet_id = OLD.id AND z.stand = 'laeuft') THEN
    RAISE EXCEPTION 'Am Kartengerät % läuft noch eine Zahlung', OLD.name USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_kartengeraete_fest BEFORE INSERT OR UPDATE OR DELETE ON openbuch_ladenkasse_kartengeraete
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_kartengeraet();

-- Der Betrag am Gerät ist die Summe des Verkaufs; wie die Zahlung ausging, steht danach fest
CREATE FUNCTION haben_openbuch_ladenkasse_kartenzahlung() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE summe bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Kartenzahlungen lassen sich nicht löschen' USING ERRCODE = 'check_violation'; END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM openbuch_ladenkasse_vorgaenge WHERE id = NEW.vorgang_id FOR UPDATE;
    SELECT coalesce(sum(p.betrag), 0) INTO summe FROM openbuch_ladenkasse_positionen p WHERE p.vorgang_id = NEW.vorgang_id
      AND NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_streichungen s WHERE s.position_id = p.id);
    IF NEW.stand <> 'laeuft' OR summe <> NEW.betrag
       OR NOT EXISTS (SELECT 1 FROM openbuch_ladenkasse_vorgaenge v JOIN openbuch_ladenkasse_kartengeraete g ON g.kasse_id = v.kasse_id
                      WHERE v.id = NEW.vorgang_id AND v.art = 'verkauf' AND g.id = NEW.geraet_id AND g.getrennt_am IS NULL)
       OR EXISTS (SELECT 1 FROM openbuch_ladenkasse_zahlversuche z WHERE z.vorgang_id = NEW.vorgang_id) THEN
      RAISE EXCEPTION 'Diese Kartenzahlung passt nicht zum Verkauf' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.stand <> 'laeuft' OR (OLD.kennung IS NOT NULL AND NEW.kennung IS DISTINCT FROM OLD.kennung)
     OR (NEW.id, NEW.vorgang_id, NEW.geraet_id, NEW.betrag, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.vorgang_id, OLD.geraet_id, OLD.betrag, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Das Ergebnis der Kartenzahlung steht fest' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_kartenzahlungen_fest BEFORE INSERT OR UPDATE OR DELETE ON openbuch_ladenkasse_kartenzahlungen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_kartenzahlung();

-- Läuft eine Kartenzahlung, ändert sich am Verkauf nichts. Ist die Karte belastet, endet er als Beleg über genau diesen Betrag
CREATE FUNCTION haben_openbuch_ladenkasse_karte_offen() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE k openbuch_ladenkasse_kartenzahlungen; vorgang uuid; neu jsonb := to_jsonb(NEW);
BEGIN
  IF TG_TABLE_NAME = 'openbuch_ladenkasse_streichungen' THEN
    SELECT vorgang_id INTO vorgang FROM openbuch_ladenkasse_positionen WHERE id = NEW.position_id;
  ELSE
    vorgang := NEW.vorgang_id;
  END IF;
  SELECT * INTO k FROM openbuch_ladenkasse_kartenzahlungen WHERE vorgang_id = vorgang AND stand <> 'gescheitert';
  IF k.id IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'openbuch_ladenkasse_zahlversuche' AND k.stand = 'bezahlt' AND neu ->> 'ergebnis' = 'beleg' AND (neu ->> 'summe')::bigint = k.betrag
     AND jsonb_array_length(neu -> 'zahlungen') = 1 AND neu -> 'zahlungen' -> 0 ->> 'art' = 'Unbar' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Zu diesem Verkauf läuft eine Kartenzahlung' USING ERRCODE = 'check_violation';
END;
$$;
CREATE TRIGGER openbuch_ladenkasse_positionen_karte BEFORE INSERT ON openbuch_ladenkasse_positionen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_karte_offen();
CREATE TRIGGER openbuch_ladenkasse_streichungen_karte BEFORE INSERT ON openbuch_ladenkasse_streichungen
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_karte_offen();
CREATE TRIGGER openbuch_ladenkasse_zahlversuche_karte BEFORE INSERT ON openbuch_ladenkasse_zahlversuche
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_ladenkasse_karte_offen();

CREATE TRIGGER openbuch_ladenkasse_kartengeraete_no_truncate BEFORE TRUNCATE ON openbuch_ladenkasse_kartengeraete FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_ladenkasse_kartengeraete_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_ladenkasse_kartengeraete FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_ladenkasse_kartenzahlungen_no_truncate BEFORE TRUNCATE ON openbuch_ladenkasse_kartenzahlungen FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_ladenkasse_kartenzahlungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_ladenkasse_kartenzahlungen FOR EACH ROW EXECUTE FUNCTION haben_audit();
