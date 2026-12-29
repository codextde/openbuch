-- Benachrichtigungen je Person, ohne Audit: abgeleitet aus Aufgaben, Kommentaren und Umsätzen, nach 90 Tagen gelöscht
CREATE TABLE openbuch_benachrichtigungen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  art text NOT NULL,
  -- Das Ereignis; jede Person erfährt es einmal, auch wenn ein Lauf es zweimal sieht
  schluessel text NOT NULL,
  titel text NOT NULL,
  text text NOT NULL DEFAULT '',
  pfad text NOT NULL,
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  -- false: Die Person will das Ereignis nur per E-Mail oder auf dem Gerät
  in_app boolean NOT NULL,
  gelesen_at timestamptz,
  mail_offen boolean NOT NULL,
  push_offen boolean NOT NULL,
  UNIQUE (user_id, schluessel)
);
CREATE INDEX openbuch_benachrichtigungen_liste ON openbuch_benachrichtigungen (user_id, erstellt_at DESC) WHERE in_app;
CREATE INDEX openbuch_benachrichtigungen_ungelesen ON openbuch_benachrichtigungen (user_id) WHERE in_app AND gelesen_at IS NULL;
CREATE INDEX openbuch_benachrichtigungen_offen ON openbuch_benachrichtigungen (user_id) WHERE mail_offen OR push_offen;

-- Was jede Person wie erfahren will; `id` ist das Konto, ohne Zeile gilt die Vorgabe
CREATE TABLE openbuch_benachrichtigung_wahl (
  id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  wege jsonb NOT NULL DEFAULT '{}',
  eingang_ab bigint NOT NULL DEFAULT 0 CHECK (eingang_ab >= 0),
  ausgang_ab bigint NOT NULL DEFAULT 100000 CHECK (ausgang_ab >= 0),
  stand_unter bigint,
  mail_takt text NOT NULL DEFAULT 'sofort' CHECK (mail_takt IN ('sofort', 'taeglich')),
  mail_stunde smallint NOT NULL DEFAULT 8 CHECK (mail_stunde BETWEEN 0 AND 23),
  mail_zuletzt_at timestamptz,
  ruhe_von smallint CHECK (ruhe_von BETWEEN 0 AND 23),
  ruhe_bis smallint CHECK (ruhe_bis BETWEEN 0 AND 23),
  CONSTRAINT openbuch_benachrichtigung_wahl_ruhe CHECK (num_nonnulls(ruhe_von, ruhe_bis) IN (0, 2))
);

-- Umsätze, die der Lauf schon angesehen hat; nach 30 Tagen gelöscht
CREATE TABLE openbuch_benachrichtigung_umsaetze (
  id uuid PRIMARY KEY,
  gesehen_at timestamptz NOT NULL DEFAULT now()
);

-- Solange ein Konto unter der Grenze einer Person liegt, steht hier eine Zeile: gemeldet wird nur das Unterschreiten
CREATE TABLE openbuch_benachrichtigung_kontostand (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  bank_account_id uuid NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
  gemeldet_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, bank_account_id)
);

-- Schlüsselpaar der Instanz für Web Push (VAPID, RFC 8292), der private Schlüssel verschlüsselt
CREATE TABLE openbuch_push_schluessel (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  public_key text NOT NULL,
  ciphertext bytea NOT NULL,
  erstellt_at timestamptz NOT NULL DEFAULT now()
);

-- Geräte, die Mitteilungen bekommen; Adresse und Schlüssel des Geräts stehen verschlüsselt in ciphertext
CREATE TABLE openbuch_push_abos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  adresse_hash text NOT NULL UNIQUE,
  geraet text NOT NULL DEFAULT '',
  ciphertext bytea NOT NULL,
  erstellt_at timestamptz NOT NULL DEFAULT now(),
  zuletzt_at timestamptz,
  fehler text NOT NULL DEFAULT ''
);
CREATE INDEX openbuch_push_abos_user ON openbuch_push_abos (user_id);

-- Wie oft OpenBuch die Konten von selbst abruft
CREATE TABLE openbuch_bankabruf (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  je_tag smallint NOT NULL DEFAULT 1 CHECK (je_tag IN (1, 2, 4))
);
CREATE TRIGGER openbuch_bankabruf_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_bankabruf
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_bankabruf_no_truncate BEFORE TRUNCATE ON openbuch_bankabruf
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
