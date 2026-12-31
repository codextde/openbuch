-- Haben meldet festgeschriebene Auftragsbestätigungen sowie festgeschriebene und stornierte Lieferscheine jetzt selbst
-- (#4491, modules/webhooks/arten.ts), unter denselben Namen wie bisher die Trigger aus api_0002: Ohne diesen Schritt käme jedes
-- Ereignis doppelt an.
DROP TRIGGER order_confirmations_openbuch_festgeschrieben ON order_confirmations;
DROP TRIGGER delivery_notes_openbuch_festgeschrieben ON delivery_notes;
DROP TRIGGER delivery_note_cancellations_openbuch_storniert ON delivery_note_cancellations;
