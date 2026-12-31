-- Die REST-API von ePages sagt nicht verlässlich, wann sich eine Bestellung geändert hat. OpenBuch merkt sich deshalb je Bestellung einen kurzen
-- Abdruck ihrer Zeitpunkte vom letzten Abruf. Shop und Verrechnungskonto holen getrennt, jede Zeile gehört zu einem davon. Ein Merkzettel ohne
-- Kundendaten, den der nächste Abruf neu schreibt; deshalb ohne Protokoll.
CREATE TABLE openbuch_shop_gesehen (
  shop_id uuid REFERENCES openbuch_shops (id) ON DELETE CASCADE,
  psp_connection_id uuid REFERENCES psp_connections (id) ON DELETE CASCADE,
  -- Kennung beim Shop
  bestellung text NOT NULL,
  abdruck text NOT NULL,
  CONSTRAINT openbuch_shop_gesehen_quelle CHECK (num_nonnulls(shop_id, psp_connection_id) = 1),
  CONSTRAINT openbuch_shop_gesehen_key UNIQUE NULLS NOT DISTINCT (shop_id, psp_connection_id, bestellung)
);
CREATE INDEX openbuch_shop_gesehen_verbindung ON openbuch_shop_gesehen (psp_connection_id);
