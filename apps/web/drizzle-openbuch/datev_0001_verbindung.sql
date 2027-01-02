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
  CHECK (num_nonnulls(mandant, mandant_name, person, verbunden_am, gueltig_bis, geprueft_am, pruefung) IN (0, 7)),
  CHECK (entzogen_am IS NULL OR mandant IS NOT NULL)
);
CREATE TRIGGER openbuch_datev_verbindungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_verbindungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_verbindungen_no_truncate BEFORE TRUNCATE ON openbuch_datev_verbindungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Seit wann OpenBuch auf diesem Server Buch führt, mit oder ohne Verbindung: Ein eingespieltes Backup, ein Umzug und ein Upgrade von
-- PostgreSQL ändern die Kennung. Was vorher an die Kanzlei ging, kann hier fehlen.
CREATE TABLE openbuch_datev_instanz (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  instanz text NOT NULL,
  seit timestamptz NOT NULL
);

-- Was als Datei hinausging, wer auch immer sie lud: Ob die Kanzlei sie bekam, weiß OpenBuch nicht, darum fragt es vor dem Senden
CREATE TABLE openbuch_datev_abrufe (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  am timestamptz NOT NULL DEFAULT now(),
  person text,
  -- stapel: Buchungen, belege: Belegpaket
  art text NOT NULL CHECK (art IN ('stapel', 'belege')),
  von date NOT NULL,
  bis date NOT NULL,
  buchungen uuid[] NOT NULL DEFAULT '{}'
);
CREATE INDEX openbuch_datev_abrufe_zeitraum ON openbuch_datev_abrufe (von, bis);
-- Die Dateien von früher aus dem Protokoll der Exporte; welche Buchungen darin stehen, sagt die Reihenfolge im Änderungsprotokoll
WITH gebucht AS MATERIALIZED (
  SELECT j.id, j.date, a.seq FROM journal_entries j
  JOIN audit_log a ON a.table_name = 'journal_entries' AND a.action = 'INSERT' AND a.row_id = j.id::text
)
INSERT INTO openbuch_datev_abrufe (am, person, art, von, bis, buchungen)
SELECT x.created_at, x.created_by, 'stapel', x.period_from, x.period_to,
  array(SELECT g.id FROM gebucht g WHERE g.date BETWEEN x.period_from AND x.period_to AND g.seq <= (SELECT l.seq FROM gebucht l WHERE l.id = x.last_entry_id))
FROM datev_exports x;

-- Eine Übertragung: erst die Belege, dann der Stapel. id geht als Reference-Id mit, daran findet OpenBuch sie in DATEV wieder.
-- Der Stapel geht höchstens einmal hinaus, nachdem „uebergabe“ dasteht. Fehlt die Antwort, sieht OpenBuch nur noch nach.
-- uebertragen: DATEV hat den Auftrag fertig, mit unserer Kennung und unserer Zahl Buchungssätze. bestaetigt: sagt ein Mensch.
-- fehler: nicht bei DATEV. ungewiss: offen, ein Mensch sieht nach. ersetzt: Der Monat ging danach noch einmal ganz hinaus.
-- doppelt: bewiesen hat DATEV ihn und einen anderen mit denselben Buchungen; entschieden_von sagt dann, wer ihn als gelöscht eingetragen hat.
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
    CHECK (status IN ('belege', 'stapel', 'uebergabe', 'pruefung', 'uebertragen', 'bestaetigt', 'fehler', 'ungewiss', 'ersetzt', 'doppelt')),
  -- Ein Mensch hat vor dem Senden bestätigt, dass die Kanzlei nichts davon hat oder nichts mehr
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
  code text,
  meldung text,
  hilfe text,
  erstellt_von text NOT NULL,
  erstellt_am timestamptz NOT NULL DEFAULT now(),
  -- Ab wann DATEV den Stapel haben kann; leer = er ging sicher nicht hinaus
  uebergeben_am timestamptz,
  fertig_am timestamptz,
  -- Nur, wenn DATEV keinen Ausgang genannt hat: So lange sieht OpenBuch weiter nach, auch nach einer zweiten Übertragung
  nachsehen_bis timestamptz,
  -- Aufträge in DATEV, derentwegen dieser Stapel nicht hinausging; die nächste Bestätigung gilt auch für sie
  fremde text[] NOT NULL DEFAULT '{}',
  -- Wer entschieden hat, was DATEV nicht sagt
  entschieden_von text,
  entschieden_am timestamptz,
  -- Seit wann bekannt ist, dass DATEV ihn hat und ein Mensch dieselben Buchungen außerdem anders bestätigt hat
  auch_bestaetigt_am timestamptz,
  CHECK ((entschieden_von IS NULL) = (entschieden_am IS NULL)),
  CHECK (auch_bestaetigt_am IS NULL OR status = 'uebertragen'),
  CHECK (status <> 'bestaetigt' OR entschieden_von IS NOT NULL),
  CHECK (num_nonnulls(sha256, dateiname, saetze) IN (0, 3)),
  CHECK (status NOT IN ('stapel', 'uebergabe') OR sha256 IS NOT NULL),
  CHECK (nachsehen_bis IS NULL OR fertig_am IS NOT NULL),
  CHECK ((fertig_am IS NULL) = (status IN ('belege', 'stapel', 'uebergabe', 'pruefung')))
);
-- Je Mandant läuft höchstens eine
CREATE UNIQUE INDEX openbuch_datev_uebertragungen_eine ON openbuch_datev_uebertragungen (umgebung, mandant) WHERE fertig_am IS NULL;
CREATE INDEX openbuch_datev_uebertragungen_monat ON openbuch_datev_uebertragungen (umgebung, mandant, monat, erstellt_am);
CREATE TRIGGER openbuch_datev_uebertragungen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_uebertragungen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_uebertragungen_no_truncate BEFORE TRUNCATE ON openbuch_datev_uebertragungen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Welche Buchungen in welcher Übertragung stehen. Die Zeilen bleiben, wie sie sind: Ob eine Buchung bei DATEV ist, sagt der Stand ihrer
-- Übertragungen. Ohne Übertragung: auf anderem Weg übergeben, das hat ein Mensch vermerkt.
CREATE TABLE openbuch_datev_stapelbuchungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  umgebung text NOT NULL CHECK (umgebung IN ('produktion', 'sandbox')),
  mandant text NOT NULL,
  buchung_id uuid NOT NULL,
  uebertragung_id uuid REFERENCES openbuch_datev_uebertragungen (id),
  -- Ob der Stapel auf ihr Belegbild verweist; leer, solange er nicht gebaut ist
  mit_verweis boolean,
  bestaetigt_von text,
  bestaetigt_am timestamptz,
  CONSTRAINT openbuch_datev_stapelbuchungen_einmal UNIQUE NULLS NOT DISTINCT (umgebung, mandant, buchung_id, uebertragung_id),
  CHECK (num_nonnulls(uebertragung_id, bestaetigt_von) = 1 AND num_nonnulls(uebertragung_id, bestaetigt_am) = 1)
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
  -- erledigt: auf anderem Weg übergeben, das hat ein Mensch vermerkt
  status text NOT NULL CHECK (status IN ('laeuft', 'gesendet', 'fehler', 'geht_nicht', 'erledigt')),
  code text,
  fehler text,
  hilfe text,
  versuche integer NOT NULL DEFAULT 0,
  uebertragung_id uuid REFERENCES openbuch_datev_uebertragungen (id),
  gesendet_am timestamptz,
  -- Wer vermerkt hat, dass die Kanzlei ihn anders bekam (erledigt) oder mit seiner Buchung verknüpft hat (gesendet)
  bestaetigt_von text,
  bestaetigt_am timestamptz,
  geaendert_am timestamptz NOT NULL DEFAULT now(),
  CHECK ((bestaetigt_von IS NULL) = (bestaetigt_am IS NULL)),
  CHECK (status <> 'erledigt' OR bestaetigt_von IS NOT NULL),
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
