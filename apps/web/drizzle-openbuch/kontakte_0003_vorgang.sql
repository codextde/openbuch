-- „Als Kontakt speichern“ nimmt den ganzen Vorgang mit, auch Auftragsbestätigungen und Lieferscheine
ALTER TABLE openbuch_beleg_kontakte DROP CONSTRAINT openbuch_beleg_kontakte_tabelle_check;
ALTER TABLE openbuch_beleg_kontakte ADD CONSTRAINT openbuch_beleg_kontakte_tabelle_check
  CHECK (tabelle IN ('invoices', 'quotes', 'order_confirmations', 'delivery_notes'));
