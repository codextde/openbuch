-- DATEV-Personenkonto nach dem Zusammenführen: Solange der alte Kontakt nicht exportiert ist, stehen seine Belege auf dem Konto des
-- bleibenden. Der Verweis zeigt immer auf den, in dem er zuerst aufging; ist dessen Nummer exportiert, bleiben sie dort, auch
-- wenn er später selbst aufgeht (anders als zusammengefuehrt_in, das auf den heutigen Kontakt zeigt)
ALTER TABLE openbuch_kontaktangaben ADD COLUMN datev_kontakt uuid REFERENCES contacts (id);

CREATE FUNCTION haben_openbuch_datev_kontakt(kontakt uuid, konto_rolle text) RETURNS uuid LANGUAGE sql STABLE AS $$
  WITH RECURSIVE weg(id, schritt) AS (
    SELECT kontakt, 0
    UNION ALL
    SELECT a.datev_kontakt, weg.schritt + 1
    FROM weg JOIN openbuch_kontaktangaben a ON a.id = weg.id
    WHERE a.datev_kontakt IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM datev_personenkonten p WHERE p.contact_id = weg.id AND p.rolle = konto_rolle)
  )
  SELECT id FROM weg ORDER BY schritt DESC LIMIT 1
$$;
