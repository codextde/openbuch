-- Mit mehreren Firmen schickt eine Firma nur E-Mails zu Zugängen, die zu keiner anderen gehören; sonst lesen deren Inhaber im Postausgang mit.
-- Dafür nennt ein wartender Hinweis den Zugang, um den es geht, und ein Link, ob ihn ein anderer Inhaber lesen konnte.
ALTER TABLE openbuch_sicherheitsmails ADD COLUMN konto text;
ALTER TABLE openbuch_konto_links ADD COLUMN mitlesbar boolean NOT NULL DEFAULT false;
