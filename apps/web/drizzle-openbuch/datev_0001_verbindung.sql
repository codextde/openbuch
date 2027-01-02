-- Direkte Verbindung zu DATEV, je Umgebung (id) eine: „sandbox“ ist die Testumgebung von DATEV und teilt mit „produktion“ nichts.
-- Clientschlüssel, Tokens und die laufende Anmeldung stehen nur in ciphertext, das haben_audit auslässt.
CREATE TABLE openbuch_datev_verbindungen (
  id text PRIMARY KEY CHECK (id IN ('produktion', 'sandbox')),
  client_id text NOT NULL,
  ciphertext bytea NOT NULL,
  -- buchungen: Buchungsdatenservice mit Belegbildern, belege: nur Belegbilderservice
  dienst text NOT NULL DEFAULT 'buchungen' CHECK (dienst IN ('buchungen', 'belege')),
  -- Umsatzsteuer im Stapel: getrennte Zeilen oder Steuerschlüssel
  steuer text NOT NULL DEFAULT 'getrennt' CHECK (steuer IN ('getrennt', 'schluessel')),
  -- „<Beraternummer>-<Mandantennummer>“; leer = nur der Client ist eingetragen
  mandant text,
  mandant_name text,
  -- Wer sich bei DATEV angemeldet hat
  person text,
  verbunden_am timestamptz,
  -- Bis wann DATEV die Verbindung ohne neue Anmeldung erneuert
  gueltig_bis timestamptz,
  entzogen_am timestamptz,
  -- Woran die letzte Anmeldung scheiterte
  letzter_fehler text NOT NULL DEFAULT '',
  geprueft_am timestamptz,
  -- Was DATEV zum Mandanten sagt: Dienste, Wirtschaftsjahre, Dateiformate, Belegtypen
  pruefung jsonb,
  geaendert_am timestamptz NOT NULL DEFAULT now(),
  -- Woran OpenBuch ein eingespieltes Backup erkennt: Kennung von Server und Datenbank, im Backup steht noch die alte
  instanz text NOT NULL DEFAULT '',
  -- Was davor gebucht wurde, kann DATEV schon haben, ohne dass es hier steht
  wiederhergestellt_am timestamptz,
  CHECK (num_nonnulls(mandant, mandant_name, person, verbunden_am, gueltig_bis, geprueft_am, pruefung) IN (0, 7)),
  CHECK (entzogen_am IS NULL OR mandant IS NOT NULL)
);
CREATE TRIGGER openbuch_datev_verbindungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_verbindungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_verbindungen_no_truncate BEFORE TRUNCATE ON openbuch_datev_verbindungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Eine Übertragung: erst die Belege, dann der Stapel. id geht als Reference-Id mit, daran findet OpenBuch sie in DATEV wieder.
-- „uebergabe“ steht vor dem Senden des Stapels: Kommt keine Antwort, sieht OpenBuch in DATEV nach, statt ihn noch einmal zu senden.
-- „suche“ sieht nur nach und sendet nie. „ersetzt“ ist endgültig: Ihre Buchungen gehören der neueren Übertragung desselben Monats.
CREATE TABLE openbuch_datev_uebertragungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  umgebung text NOT NULL CHECK (umgebung IN ('produktion', 'sandbox')),
  mandant text NOT NULL,
  dienst text NOT NULL CHECK (dienst IN ('buchungen', 'belege')),
  -- monat: alles, was noch nicht bei DATEV ist; erneut: der ganze Monat noch einmal; belege: nur Belege
  art text NOT NULL CHECK (art IN ('monat', 'erneut', 'belege')),
  -- Wirtschaftsjahr und Kalendermonat JJJJ-MM
  jahr integer NOT NULL,
  monat text NOT NULL CHECK (monat ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  -- Nur diese Belege; leer = alle des Monats
  quellen uuid[],
  status text NOT NULL DEFAULT 'belege'
    CHECK (status IN ('belege', 'stapel', 'uebergabe', 'suche', 'pruefung', 'uebertragen', 'teilweise', 'fehler', 'ungewiss', 'ersetzt')),
  -- Ein Mensch hat bestätigt, dass die Kanzlei diesen Monat nicht oder nicht mehr hat
  bestaetigt boolean NOT NULL DEFAULT false,
  buchungen integer NOT NULL DEFAULT 0,
  -- Buchungssätze in der Datei
  saetze integer,
  belege integer NOT NULL DEFAULT 0,
  belege_offen integer NOT NULL DEFAULT 0,
  -- Der gesendete Stapel, unverändert gespeichert
  sha256 text,
  dateiname text,
  -- Auftrag in DATEV, Weg ab der Adresse der Schnittstelle
  auftrag text,
  naechster_lauf timestamptz NOT NULL DEFAULT now(),
  arbeitet_bis timestamptz,
  -- Störungen nacheinander
  versuche integer NOT NULL DEFAULT 0,
  -- Wie oft der Stapel hinausging; ein zweites Mal nur, wenn DATEV ihn sicher nicht hat
  sendungen integer NOT NULL DEFAULT 0,
  code text,
  meldung text,
  hilfe text,
  erstellt_von text NOT NULL,
  erstellt_am timestamptz NOT NULL DEFAULT now(),
  uebergeben_am timestamptz,
  fertig_am timestamptz,
  CHECK (num_nonnulls(sha256, dateiname, saetze) IN (0, 3)),
  CHECK (status NOT IN ('stapel', 'uebergabe') OR sha256 IS NOT NULL),
  CHECK ((fertig_am IS NULL) = (status IN ('belege', 'stapel', 'uebergabe', 'suche', 'pruefung')))
);
-- Je Mandant läuft höchstens eine
CREATE UNIQUE INDEX openbuch_datev_uebertragungen_eine ON openbuch_datev_uebertragungen (umgebung, mandant) WHERE fertig_am IS NULL;
CREATE INDEX openbuch_datev_uebertragungen_monat ON openbuch_datev_uebertragungen (umgebung, mandant, monat, erstellt_am);
CREATE TRIGGER openbuch_datev_uebertragungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_uebertragungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_uebertragungen_no_truncate BEFORE TRUNCATE ON openbuch_datev_uebertragungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Jede Buchung gehört je Mandant genau einer Übertragung, die sie noch senden kann oder gesendet hat. Frei wird sie nur, wenn DATEV sie
-- sicher ablehnt oder ein Mensch sie als nicht angekommen vermerkt; eine neue Übertragung des ganzen Monats übernimmt sie.
CREATE TABLE openbuch_datev_stapelbuchungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  umgebung text NOT NULL CHECK (umgebung IN ('produktion', 'sandbox')),
  mandant text NOT NULL,
  buchung_id uuid NOT NULL,
  -- leer = auf anderem Weg übergeben, von Hand vermerkt
  uebertragung_id uuid REFERENCES openbuch_datev_uebertragungen (id),
  -- Ob der Stapel auf ihr Belegbild verweist; leer, solange er nicht gebaut ist
  mit_verweis boolean,
  CONSTRAINT openbuch_datev_stapelbuchungen_einmal UNIQUE (umgebung, mandant, buchung_id)
);
CREATE INDEX openbuch_datev_stapelbuchungen_uebertragung ON openbuch_datev_stapelbuchungen (uebertragung_id);
CREATE TRIGGER openbuch_datev_stapelbuchungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_stapelbuchungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_stapelbuchungen_no_truncate BEFORE TRUNCATE ON openbuch_datev_stapelbuchungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Stand je Datei. Die GUID vergibt OpenBuch: Nimmt DATEV sie ein zweites Mal nicht an, liegt der Beleg schon dort.
CREATE TABLE openbuch_datev_belege (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  umgebung text NOT NULL CHECK (umgebung IN ('produktion', 'sandbox')),
  mandant text NOT NULL,
  art text NOT NULL CHECK (art IN ('rechnung', 'beleg', 'direktbuchung', 'kasse')),
  quelle_id uuid NOT NULL,
  -- Welche Datei der Quelle: ihr SHA-256, bei erzeugten Rechnungen die Endung
  datei text NOT NULL,
  guid uuid NOT NULL,
  name text NOT NULL,
  -- erledigt: auf anderem Weg übergeben, von Hand vermerkt
  status text NOT NULL CHECK (status IN ('laeuft', 'gesendet', 'fehler', 'geht_nicht', 'erledigt')),
  code text,
  fehler text,
  hilfe text,
  versuche integer NOT NULL DEFAULT 0,
  uebertragung_id uuid REFERENCES openbuch_datev_uebertragungen (id),
  gesendet_am timestamptz,
  geaendert_am timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT openbuch_datev_belege_guid UNIQUE (umgebung, mandant, guid),
  CONSTRAINT openbuch_datev_belege_einmal UNIQUE (umgebung, mandant, quelle_id, datei)
);
CREATE TRIGGER openbuch_datev_belege_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_belege
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_belege_no_truncate BEFORE TRUNCATE ON openbuch_datev_belege
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Technisches Protokoll aller Anfragen an DATEV, 30 Tage lang und nie mit Clientschlüssel oder Token; DATEV verlangt mindestens 14 Tage
CREATE TABLE openbuch_datev_anfragen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  umgebung text NOT NULL CHECK (umgebung IN ('produktion', 'sandbox')),
  am timestamptz NOT NULL DEFAULT now(),
  dauer_ms integer NOT NULL,
  methode text NOT NULL,
  adresse text NOT NULL,
  kopf jsonb NOT NULL,
  -- leer = keine Antwort
  status integer,
  antwort_kopf jsonb NOT NULL DEFAULT '{}',
  -- Nur bei Fehlern und beim Stand eines Auftrags
  antwort text NOT NULL DEFAULT ''
);
CREATE INDEX openbuch_datev_anfragen_am ON openbuch_datev_anfragen (am);
