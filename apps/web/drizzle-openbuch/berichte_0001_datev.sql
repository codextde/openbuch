-- DATEV-Export: Einstellungen, Konten der Kanzlei und eigener Buchungstext je Beleg
CREATE TABLE openbuch_datev_optionen (
  id smallint PRIMARY KEY DEFAULT 1,
  kontenlaenge smallint NOT NULL DEFAULT 4,
  leistungsdatum boolean NOT NULL DEFAULT false,
  ust_id boolean NOT NULL DEFAULT false,
  paket_mb smallint NOT NULL DEFAULT 100,
  CONSTRAINT openbuch_datev_optionen_eine CHECK (id = 1),
  CONSTRAINT openbuch_datev_optionen_kontenlaenge CHECK (kontenlaenge BETWEEN 4 AND 8),
  CONSTRAINT openbuch_datev_optionen_paket_mb CHECK (paket_mb BETWEEN 10 AND 450)
);
CREATE TRIGGER openbuch_datev_optionen_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_optionen
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_optionen_no_truncate BEFORE TRUNCATE ON openbuch_datev_optionen
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Nummer eines Sachkontos bei der Steuerberatung, nur für die Datei; das Journal bleibt
CREATE TABLE openbuch_datev_konten (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kontenrahmen kontenrahmen NOT NULL,
  konto text NOT NULL,
  ziel text NOT NULL,
  CONSTRAINT openbuch_datev_konten_konto CHECK (konto ~ '^\d{4}$'),
  CONSTRAINT openbuch_datev_konten_ziel CHECK (ziel ~ '^\d{4,8}$' AND ziel !~ '^0+$'),
  CONSTRAINT openbuch_datev_konten_einmal UNIQUE (kontenrahmen, konto)
);
CREATE TRIGGER openbuch_datev_konten_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_konten
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_konten_no_truncate BEFORE TRUNCATE ON openbuch_datev_konten
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- Buchungstext für die Kanzlei je Beleg; id ist der Beleg. Eigene Tabelle, weil der gebuchte Beleg versiegelt ist
CREATE TABLE openbuch_datev_buchungstexte (
  id uuid PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
  buchungstext text NOT NULL,
  CONSTRAINT openbuch_datev_buchungstexte_laenge CHECK (char_length(buchungstext) BETWEEN 1 AND 60)
);
CREATE TRIGGER openbuch_datev_buchungstexte_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_datev_buchungstexte
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_datev_buchungstexte_no_truncate BEFORE TRUNCATE ON openbuch_datev_buchungstexte
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
