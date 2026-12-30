-- Webhooks für jede Änderung. Was eine Tabelle selbst zeigt (angelegt, geändert, gelöscht), merken Trigger hier vor, damit kein
-- Weg an einem Ereignis vorbeiführt; der Zusteller macht daraus Zustellungen (modules/webhooks/aenderungen.ts). Ohne aktiven
-- Webhook, der das Ereignis abonniert hat, schreiben sie nichts. Betriebsdaten, ohne Audit-Log.
CREATE TABLE openbuch_webhook_ereignisse (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  art text NOT NULL,
  objekt_id uuid NOT NULL,
  -- Je Transaktion höchstens ein Ereignis derselben Art zu einem Objekt
  vorgang xid8 NOT NULL DEFAULT pg_current_xact_id(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT openbuch_webhook_ereignisse_einmal UNIQUE (vorgang, art, objekt_id)
);

-- Rechnungen, die schon als überfällig gemeldet sind, mit der Fälligkeit; auch ohne Abonnenten
CREATE TABLE openbuch_webhook_ueberfaellig (
  invoice_id uuid PRIMARY KEY REFERENCES invoices (id) ON DELETE CASCADE,
  due_date date NOT NULL,
  gemeldet_at timestamptz NOT NULL DEFAULT now()
);

-- Ein über die API angelegter Webhook darf ins eigene Netz nur, wenn sein Token das Recht webhooks:intern hat. Vorhandene
-- Webhooks und die aus den Einstellungen dürfen es wie bisher.
ALTER TABLE webhooks ADD COLUMN openbuch_eigenes_netz boolean NOT NULL DEFAULT true;

-- Merkt das Ereignis aus dem ersten Argument vor; das zweite nennt die Spalte mit dem Objekt, sonst id
CREATE FUNCTION haben_openbuch_webhook_vormerken() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  ereignis text := TG_ARGV[0];
  zeile jsonb;
  objekt uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM webhooks w WHERE w.enabled AND ereignis = ANY (w.events)) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN zeile := to_jsonb(OLD); ELSE zeile := to_jsonb(NEW); END IF;
  objekt := (zeile ->> coalesce(TG_ARGV[1], 'id'))::uuid;
  -- Beim Festschreiben wird aus dem Entwurf unter derselben Kennung der Lieferschein; gelöscht ist er damit nicht
  IF ereignis = 'lieferschein.geloescht' AND EXISTS (SELECT 1 FROM delivery_notes n WHERE n.id = objekt) THEN
    RETURN NULL;
  END IF;
  INSERT INTO openbuch_webhook_ereignisse (art, objekt_id) VALUES (ereignis, objekt)
    ON CONFLICT ON CONSTRAINT openbuch_webhook_ereignisse_einmal DO NOTHING;
  RETURN NULL;
END;
$$;

-- Festschreiben in derselben Transaktion: Anlegen und Ändern des Entwurfs davor zählen nicht mehr. Argumente: die Ereignisse
CREATE FUNCTION haben_openbuch_webhook_verwerfen() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM openbuch_webhook_ereignisse e
    WHERE e.vorgang = pg_current_xact_id() AND e.objekt_id = NEW.id AND e.art = ANY (TG_ARGV::text[]);
  RETURN NULL;
END;
$$;

CREATE TRIGGER invoices_openbuch_angelegt AFTER INSERT ON invoices FOR EACH ROW
  WHEN (NEW.status = 'draft') EXECUTE FUNCTION haben_openbuch_webhook_vormerken('rechnung.angelegt');
CREATE TRIGGER invoices_openbuch_geaendert AFTER UPDATE ON invoices FOR EACH ROW
  WHEN (OLD.status = 'draft' AND NEW.status = 'draft' AND NEW.created_at < now() AND OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('rechnung.geaendert');
CREATE TRIGGER invoices_openbuch_geloescht AFTER DELETE ON invoices FOR EACH ROW
  WHEN (OLD.status = 'draft') EXECUTE FUNCTION haben_openbuch_webhook_vormerken('rechnung.geloescht');
CREATE TRIGGER invoices_openbuch_festgeschrieben AFTER UPDATE ON invoices FOR EACH ROW
  WHEN (OLD.status = 'draft' AND NEW.status = 'final')
  EXECUTE FUNCTION haben_openbuch_webhook_verwerfen('rechnung.angelegt', 'rechnung.geaendert');
CREATE TRIGGER write_offs_openbuch_ausgebucht AFTER INSERT ON write_offs FOR EACH ROW
  WHEN (NEW.kind = 'forderungsausfall' AND NEW.invoice_id IS NOT NULL AND NEW.reverses_id IS NULL)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('rechnung.ausgebucht', 'invoice_id');
CREATE TRIGGER dunnings_openbuch_erstellt AFTER INSERT ON dunnings FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('mahnung.erstellt', 'invoice_id');

CREATE TRIGGER quotes_openbuch_angelegt AFTER INSERT ON quotes FOR EACH ROW
  WHEN (NEW.status = 'draft') EXECUTE FUNCTION haben_openbuch_webhook_vormerken('angebot.angelegt');
CREATE TRIGGER quotes_openbuch_geaendert AFTER UPDATE ON quotes FOR EACH ROW
  WHEN (OLD.status = 'draft' AND NEW.status = 'draft' AND NEW.created_at < now() AND OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('angebot.geaendert');
CREATE TRIGGER quotes_openbuch_geloescht AFTER DELETE ON quotes FOR EACH ROW
  WHEN (OLD.status = 'draft') EXECUTE FUNCTION haben_openbuch_webhook_vormerken('angebot.geloescht');
CREATE TRIGGER quotes_openbuch_festgeschrieben AFTER UPDATE ON quotes FOR EACH ROW
  WHEN (OLD.status = 'draft' AND NEW.status = 'final')
  EXECUTE FUNCTION haben_openbuch_webhook_verwerfen('angebot.angelegt', 'angebot.geaendert');

-- Auftragsbestätigungen ändern sich nicht mehr; geändert ist, was geliefert ist
CREATE TRIGGER order_confirmations_openbuch_festgeschrieben AFTER INSERT ON order_confirmations FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('auftragsbestaetigung.festgeschrieben');

CREATE TRIGGER delivery_note_drafts_openbuch_angelegt AFTER INSERT ON delivery_note_drafts FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('lieferschein.angelegt');
CREATE TRIGGER delivery_note_drafts_openbuch_geaendert AFTER UPDATE ON delivery_note_drafts FOR EACH ROW
  WHEN (NEW.created_at < now() AND OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('lieferschein.geaendert');
CREATE TRIGGER delivery_note_drafts_openbuch_geloescht AFTER DELETE ON delivery_note_drafts FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('lieferschein.geloescht');
CREATE TRIGGER delivery_notes_openbuch_festgeschrieben AFTER INSERT ON delivery_notes FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('lieferschein.festgeschrieben');
CREATE TRIGGER delivery_notes_openbuch_entwurf AFTER INSERT ON delivery_notes FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_verwerfen('lieferschein.angelegt', 'lieferschein.geaendert', 'lieferschein.geloescht');
CREATE TRIGGER delivery_notes_openbuch_lieferstand AFTER INSERT ON delivery_notes FOR EACH ROW
  WHEN (NEW.order_confirmation_id IS NOT NULL)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('auftragsbestaetigung.geaendert', 'order_confirmation_id');
CREATE TRIGGER delivery_note_cancellations_openbuch_storniert AFTER INSERT ON delivery_note_cancellations FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('lieferschein.storniert', 'delivery_note_id');

CREATE FUNCTION haben_openbuch_webhook_lieferstorno() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO openbuch_webhook_ereignisse (art, objekt_id)
    SELECT 'auftragsbestaetigung.geaendert', n.order_confirmation_id FROM delivery_notes n
      WHERE n.id = NEW.delivery_note_id AND n.order_confirmation_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM webhooks w WHERE w.enabled AND 'auftragsbestaetigung.geaendert' = ANY (w.events))
    ON CONFLICT ON CONSTRAINT openbuch_webhook_ereignisse_einmal DO NOTHING;
  RETURN NULL;
END;
$$;
CREATE TRIGGER delivery_note_cancellations_openbuch_lieferstand AFTER INSERT ON delivery_note_cancellations FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_lieferstorno();

-- Auslesen im Hintergrund meldet erst sein Ergebnis, nicht jeden Schritt der Warteschlange
CREATE TRIGGER documents_openbuch_geaendert AFTER UPDATE ON documents FOR EACH ROW
  WHEN (OLD.status <> 'gebucht' AND NEW.status <> 'gebucht' AND NEW.uploaded_at < now()
    AND NEW.extraction_status NOT IN ('wartet', 'laeuft') AND OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('beleg.geaendert');
CREATE TRIGGER documents_openbuch_gebucht AFTER UPDATE ON documents FOR EACH ROW
  WHEN (OLD.status <> 'gebucht' AND NEW.status = 'gebucht')
  EXECUTE FUNCTION haben_openbuch_webhook_verwerfen('beleg.geaendert');
CREATE TRIGGER documents_openbuch_geloescht AFTER DELETE ON documents FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('beleg.geloescht');
CREATE TRIGGER document_cancellations_openbuch_storniert AFTER INSERT ON document_cancellations FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('beleg.storniert', 'document_id');
CREATE TRIGGER allocations_openbuch_beleg AFTER INSERT ON allocations FOR EACH ROW
  WHEN (NEW.document_id IS NOT NULL) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('beleg.zahlung', 'document_id');
CREATE TRIGGER cash_entries_openbuch_beleg AFTER INSERT ON cash_entries FOR EACH ROW
  WHEN (NEW.document_id IS NOT NULL) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('beleg.zahlung', 'document_id');
CREATE TRIGGER write_offs_openbuch_beleg AFTER INSERT ON write_offs FOR EACH ROW
  WHEN (NEW.document_id IS NOT NULL) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('beleg.zahlung', 'document_id');

CREATE TRIGGER articles_openbuch_angelegt AFTER INSERT ON articles FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('artikel.angelegt');
CREATE TRIGGER articles_openbuch_geaendert AFTER UPDATE ON articles FOR EACH ROW
  WHEN (NEW.created_at < now() AND OLD.* IS DISTINCT FROM NEW.* AND NOT (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL))
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('artikel.geaendert');
CREATE TRIGGER articles_openbuch_archiviert AFTER UPDATE ON articles FOR EACH ROW
  WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('artikel.archiviert');
CREATE TRIGGER articles_openbuch_geloescht AFTER DELETE ON articles FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('artikel.geloescht');
CREATE TRIGGER contacts_openbuch_geloescht AFTER DELETE ON contacts FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('kontakt.geloescht');

-- Der Lauf rückt nur den Termin weiter; das ist keine Änderung der Vorlage
CREATE TRIGGER recurring_invoices_openbuch_angelegt AFTER INSERT ON recurring_invoices FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('vorlage.angelegt');
CREATE TRIGGER recurring_invoices_openbuch_geaendert AFTER UPDATE ON recurring_invoices FOR EACH ROW
  WHEN (NEW.created_at < now() AND OLD.last_run_at IS NOT DISTINCT FROM NEW.last_run_at AND OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('vorlage.geaendert');
CREATE TRIGGER recurring_invoices_openbuch_geloescht AFTER DELETE ON recurring_invoices FOR EACH ROW
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('vorlage.geloescht');
CREATE TRIGGER recurring_invoices_openbuch_fehlgeschlagen AFTER UPDATE ON recurring_invoices FOR EACH ROW
  WHEN (OLD.last_error IS NULL AND NEW.last_error IS NOT NULL)
  EXECUTE FUNCTION haben_openbuch_webhook_vormerken('vorlage.fehlgeschlagen');

-- Nur Umsätze der letzten 30 Tage: Der erste Abruf eines Kontos und ein Umzug melden sonst Jahre auf einmal
CREATE TRIGGER bank_transactions_openbuch_neu AFTER INSERT ON bank_transactions FOR EACH ROW
  WHEN (NEW.booking_date > current_date - 30) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('bank.umsatz_neu');

CREATE TRIGGER vat_return_submissions_openbuch_gesendet AFTER INSERT ON vat_return_submissions FOR EACH ROW
  WHEN (NEW.kind = 'send' AND NEW.ok) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('elster.gesendet');
CREATE TRIGGER vat_extension_submissions_openbuch_gesendet AFTER INSERT ON vat_extension_submissions FOR EACH ROW
  WHEN (NEW.kind = 'send' AND NEW.ok) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('elster.gesendet');
CREATE TRIGGER zm_submissions_openbuch_gesendet AFTER INSERT ON zm_submissions FOR EACH ROW
  WHEN (NEW.kind = 'send' AND NEW.ok) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('elster.gesendet');
CREATE TRIGGER annual_submissions_openbuch_gesendet AFTER INSERT ON annual_submissions FOR EACH ROW
  WHEN (NEW.kind = 'send' AND NEW.ok) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('elster.gesendet');
CREATE TRIGGER kapest_submissions_openbuch_gesendet AFTER INSERT ON kapest_submissions FOR EACH ROW
  WHEN (NEW.kind = 'send' AND NEW.ok) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('elster.gesendet');
CREATE TRIGGER lsta_submissions_openbuch_gesendet AFTER INSERT ON lsta_submissions FOR EACH ROW
  WHEN (NEW.kind = 'send' AND NEW.ok) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('elster.lohn_gesendet');
CREATE TRIGGER lstb_submissions_openbuch_gesendet AFTER INSERT ON lstb_submissions FOR EACH ROW
  WHEN (NEW.kind = 'send' AND NEW.ok) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('elster.lohn_gesendet');
CREATE TRIGGER elster_messages_openbuch_gesendet AFTER INSERT ON elster_messages FOR EACH ROW
  WHEN (NEW.kind = 'send' AND NEW.ok) EXECUTE FUNCTION haben_openbuch_webhook_vormerken('elster.gesendet');

CREATE TRIGGER token_events_openbuch_widerrufen AFTER INSERT ON token_events FOR EACH ROW
  WHEN (NEW.kind = 'api' AND NEW.action LIKE 'widerrufen%') EXECUTE FUNCTION haben_openbuch_webhook_vormerken('token.widerrufen', 'token_id');
