-- Rang bei mehreren Pfändungen am selben Tag und Bezüge, die von Hand als unpfändbar gekennzeichnet sind (docs/lohn-pfaendung.md)
ALTER TABLE openbuch_pfaendungen
  ADD COLUMN zugestellt_um text NOT NULL DEFAULT '' CHECK (zugestellt_um ~ '^(([01][0-9]|2[0-3]):[0-5][0-9])?$');
ALTER TABLE openbuch_lohnangaben ADD COLUMN unpfaendbar boolean NOT NULL DEFAULT false;
