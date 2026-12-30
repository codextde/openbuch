-- Mehrere Firmen in einer Installation (docs/mehrere-firmen.md): je Firma eine Datenbank, dazu die Zentrale mit den Zugängen.
-- Die Tabellen gibt es überall, gefüllt sind sie nur an einer Stelle: das Verzeichnis und die Zugänge in der Zentrale, vor der
-- zweiten Firma die erste Bestellung in der Datenbank der ersten; die Anmeldungen in jeder Firma.
CREATE TABLE openbuch_firmen (
  nr integer PRIMARY KEY CHECK (nr >= 1),
  kennung text NOT NULL UNIQUE CHECK (kennung ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
  name text NOT NULL CHECK (btrim(name) <> ''),
  farbe text CHECK (farbe IS NULL OR farbe ~ '^#[0-9A-F]{6}$'),
  -- bestellt: Datenbank fehlt noch; bereit: Datenbank steht, Stammdaten fehlen; archiviert: nur noch lesbar über das Backup
  stand text NOT NULL DEFAULT 'bestellt' CHECK (stand IN ('bestellt', 'bereit', 'aktiv', 'archiviert')),
  -- Angaben des Formulars, bis die Firma eingerichtet ist
  angaben jsonb,
  fehler text,
  angelegt_von text,
  angelegt_am timestamptz NOT NULL DEFAULT now(),
  archiviert_am timestamptz,
  -- Die erste Firma trägt die Installation
  CHECK (nr <> 1 OR stand = 'aktiv')
);
--> statement-breakpoint
CREATE TRIGGER openbuch_firmen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_firmen FOR EACH ROW EXECUTE FUNCTION haben_audit();
--> statement-breakpoint
CREATE TRIGGER openbuch_firmen_truncate BEFORE TRUNCATE ON openbuch_firmen FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
-- Wer in welcher Firma einen Zugang hat, für Umschalter und Startseite. Was er dort darf, steht nur in der Firma.
CREATE TABLE openbuch_firmen_zugaenge (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  firma integer NOT NULL REFERENCES openbuch_firmen(nr),
  seit timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, firma)
);
--> statement-breakpoint
CREATE TRIGGER openbuch_firmen_zugaenge_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_firmen_zugaenge FOR EACH ROW EXECUTE FUNCTION haben_audit();
--> statement-breakpoint
CREATE TRIGGER openbuch_firmen_zugaenge_truncate BEFORE TRUNCATE ON openbuch_firmen_zugaenge FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
--> statement-breakpoint
-- Die Sitzung liegt in der Zentrale. Der erste Aufruf einer Firma damit zählt dort als Anmeldung (user_logins), jeder weitere nicht.
CREATE TABLE openbuch_firmen_sitzungen (
  sitzung text PRIMARY KEY,
  user_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX openbuch_firmen_sitzungen_at ON openbuch_firmen_sitzungen (at);
