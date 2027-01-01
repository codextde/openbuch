-- 1. Wer eine Lastschrift einzieht: die Gläubiger-ID, wie die Bank sie nennt. Damit erkennt OpenBuch den Einzug eines Lieferanten
-- auch von einer anderen IBAN. Die drei Zeichen der Geschäftsbereichskennung gehören nicht zur Kennung und stehen hier als ZZZ.
CREATE TABLE openbuch_umsatz_glaeubiger (
  transaction_id uuid PRIMARY KEY REFERENCES bank_transactions(id) ON DELETE CASCADE,
  glaeubiger_id text NOT NULL CHECK (glaeubiger_id ~ '^[A-Z]{2}[0-9]{2}ZZZ[A-Z0-9]{1,28}$')
);
CREATE INDEX openbuch_umsatz_glaeubiger_id ON openbuch_umsatz_glaeubiger (glaeubiger_id);
-- Bisherige Umsätze: deutsche Kennungen aus dem Verwendungszweck
INSERT INTO openbuch_umsatz_glaeubiger (transaction_id, glaeubiger_id)
SELECT id, left(kennung, 4) || 'ZZZ' || substr(kennung, 8)
  FROM (SELECT id, substring(upper(purpose) FROM '\mDE[0-9]{2}[A-Z0-9]{3}0[0-9]{10}\M') AS kennung FROM bank_transactions WHERE amount < 0) t
 WHERE kennung IS NOT NULL;
-- Wie der Umsatz selbst: ab dem Import unveränderlich
CREATE TRIGGER openbuch_umsatz_glaeubiger_append_only BEFORE UPDATE OR DELETE ON openbuch_umsatz_glaeubiger
  FOR EACH ROW EXECUTE FUNCTION haben_append_only();
CREATE TRIGGER openbuch_umsatz_glaeubiger_audit AFTER INSERT ON openbuch_umsatz_glaeubiger
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_umsatz_glaeubiger_no_truncate BEFORE TRUNCATE ON openbuch_umsatz_glaeubiger
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

-- 2. Was jemand vor einer Überweisung bestätigt hat: die Zahlungen, denen sie gleicht. Das gilt nur für diese Überweisung; als
-- verschieden gelten zwei Zahlungen erst, wenn beide im selben Klick hinausgingen oder jemand es sagt.
ALTER TABLE openbuch_ueberweisung_posten ADD COLUMN bestaetigt text[] NOT NULL DEFAULT '{}';

-- 3. Doppelt gezahlt: Bis das Geld zurückkommt, ist es eine Forderung an den Lieferanten
ALTER TABLE openbuch_posten DROP CONSTRAINT openbuch_posten_art_check;
ALTER TABLE openbuch_posten ADD CONSTRAINT openbuch_posten_art_check CHECK (art IN ('reisekosten', 'kautionErhalten', 'kautionGezahlt', 'durchlaufend',
  'darlehenGegeben', 'gesellschafterdarlehen', 'gesellschafterforderung', 'stilleBeteiligung', 'anzahlung', 'rueckforderung'));
