-- Einzelpreise mit bis zu vier Nachkommastellen (Zehntausendstel, 0,0185 € = 185) neben dem Preis in Cent und der Artikel
-- hinter einer Position. invoice_lines und quote_lines gehen in Siegel ein, deshalb je eine Tabelle daneben: Zeilen gibt es
-- nur, wo ein Wert gesetzt ist, id ist die der Position.
CREATE TABLE openbuch_invoice_line_extras (
  id uuid PRIMARY KEY REFERENCES invoice_lines(id) ON DELETE CASCADE,
  unit_price_exact bigint,
  article_id uuid REFERENCES articles(id)
);
CREATE INDEX openbuch_invoice_line_extras_article ON openbuch_invoice_line_extras (article_id) WHERE article_id IS NOT NULL;
CREATE TABLE openbuch_quote_line_extras (
  id uuid PRIMARY KEY REFERENCES quote_lines(id) ON DELETE CASCADE,
  unit_price_exact bigint,
  article_id uuid REFERENCES articles(id)
);
CREATE INDEX openbuch_quote_line_extras_article ON openbuch_quote_line_extras (article_id) WHERE article_id IS NOT NULL;

-- Fest mit dem Beleg wie die Position selbst. Der genaue Preis muss gerundet der versiegelte Preis in Cent sein.
CREATE FUNCTION haben_openbuch_invoice_line_extra_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  line uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.id ELSE OLD.id END;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'Die Angaben gehören fest zu Position %', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.id = line AND i.locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Die Rechnung zu Position % ist festgeschrieben, Positionen sind unveränderlich', line USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.unit_price_exact IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM invoice_lines l WHERE l.id = NEW.id AND l.unit_price = round(NEW.unit_price_exact / 100.0)) THEN
    RAISE EXCEPTION 'Der genaue Einzelpreis passt nicht zu Position %', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE FUNCTION haben_openbuch_quote_line_extra_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  line uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.id ELSE OLD.id END;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'Die Angaben gehören fest zu Position %', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM quote_lines l JOIN quotes q ON q.id = l.quote_id WHERE l.id = line AND q.locked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Das Angebot zu Position % ist festgeschrieben, Positionen sind unveränderlich', line USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.unit_price_exact IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM quote_lines l WHERE l.id = NEW.id AND l.unit_price = round(NEW.unit_price_exact / 100.0)) THEN
    RAISE EXCEPTION 'Der genaue Einzelpreis passt nicht zu Position %', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_invoice_line_extras_locked BEFORE INSERT OR UPDATE OR DELETE ON openbuch_invoice_line_extras
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_invoice_line_extra_guard();
CREATE TRIGGER openbuch_invoice_line_extras_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_invoice_line_extras
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_invoice_line_extras_no_truncate BEFORE TRUNCATE ON openbuch_invoice_line_extras
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();
CREATE TRIGGER openbuch_quote_line_extras_locked BEFORE INSERT OR UPDATE OR DELETE ON openbuch_quote_line_extras
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_quote_line_extra_guard();
CREATE TRIGGER openbuch_quote_line_extras_audit AFTER INSERT OR UPDATE OR DELETE ON openbuch_quote_line_extras
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
CREATE TRIGGER openbuch_quote_line_extras_no_truncate BEFORE TRUNCATE ON openbuch_quote_line_extras
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();

ALTER TABLE articles ADD COLUMN unit_price_exact bigint;
-- Wer nur unit_price schreibt, kennt den genauen Preis nicht; ein veralteter dürfte nicht weiter gelten
CREATE FUNCTION haben_openbuch_article_price() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.unit_price <> round(NEW.unit_price_exact / 100.0) THEN
    NEW.unit_price_exact := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER openbuch_articles_price BEFORE INSERT OR UPDATE ON articles
  FOR EACH ROW EXECUTE FUNCTION haben_openbuch_article_price();
