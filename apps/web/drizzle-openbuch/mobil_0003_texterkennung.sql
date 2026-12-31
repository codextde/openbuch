-- Wörter aus Scans und Fotos mit ihrer Lage auf der Seite, gelesen vom Dienst texterkennung. Abgeleitet aus der Datei und
-- jederzeit neu erzeugbar, deshalb ohne Audit; der Text für die Suche steht in file_texts. Beides geht mit dem Beleg
CREATE TABLE openbuch_texterkennung (
  document_id uuid PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
  stand text NOT NULL DEFAULT 'offen' CHECK (stand IN ('offen', 'fertig', 'aufgegeben')),
  versuche integer NOT NULL DEFAULT 1 CHECK (versuche > 0),
  begonnen_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE openbuch_erkannte_seiten (
  document_id uuid NOT NULL REFERENCES openbuch_texterkennung (document_id) ON DELETE CASCADE,
  seite integer NOT NULL CHECK (seite > 0),
  inhalt jsonb NOT NULL,
  PRIMARY KEY (document_id, seite)
);
