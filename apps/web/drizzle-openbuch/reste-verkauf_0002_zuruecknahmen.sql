-- Webhooks für Zurückgenommenes: eine Mahnung, die Antwort auf ein Angebot und der Widerruf eines Verbrauchers im Kundenportal
-- (§ 355 BGB). Vormerken wie in api_0002_webhook_ereignisse.sql; ohne Abonnenten schreiben die Trigger nichts.
CREATE FUNCTION haben_openbuch_webhook_mahnruecknahme() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO openbuch_webhook_ereignisse (art, objekt_id)
    SELECT 'mahnung.zurueckgenommen', d.invoice_id FROM dunnings d
      WHERE d.id = NEW.id AND EXISTS (SELECT 1 FROM webhooks w WHERE w.enabled AND 'mahnung.zurueckgenommen' = ANY (w.events))
    ON CONFLICT ON CONSTRAINT openbuch_webhook_ereignisse_einmal DO NOTHING;
  RETURN NULL;
END;
$$;
CREATE TRIGGER openbuch_dunning_withdrawals_webhook AFTER INSERT ON openbuch_dunning_withdrawals FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_mahnruecknahme();

CREATE FUNCTION haben_openbuch_webhook_widerruf() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO openbuch_webhook_ereignisse (art, objekt_id)
    SELECT 'angebot.widerrufen', a.quote_id FROM openbuch_quote_answers a
      WHERE a.id = NEW.answer_id AND EXISTS (SELECT 1 FROM webhooks w WHERE w.enabled AND 'angebot.widerrufen' = ANY (w.events))
    ON CONFLICT ON CONSTRAINT openbuch_webhook_ereignisse_einmal DO NOTHING;
  RETURN NULL;
END;
$$;
CREATE TRIGGER openbuch_quote_withdrawals_webhook AFTER INSERT ON openbuch_quote_withdrawals FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_widerruf();

CREATE TRIGGER quotes_openbuch_antwort_zurueck AFTER UPDATE ON quotes FOR EACH ROW
  WHEN (OLD.decision IS NOT NULL AND NEW.decision IS NULL)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('angebot.antwort_zurueckgenommen');
