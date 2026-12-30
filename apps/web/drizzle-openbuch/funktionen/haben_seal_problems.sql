-- Grundlage: 0480_siegel_dokumente.sql
-- Von einer zurückgenommenen AfA (openbuch_anlagen_afa_storno) zählt nur ihre eigene Zeile: Abgang, Sonder-AfA und Wechsel zur
-- linearen AfA stehen an der Anlage und dürfen sich danach für dieses Jahr wieder ändern. Das Siegel selbst bleibt geprüft.
CREATE OR REPLACE FUNCTION haben_seal_problems(kind text, nr integer, builder text, paths jsonpath[], max_rows integer)
RETURNS TABLE (art text, tabelle text, zeile text, seq bigint, befund text)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  teile jsonb := CASE WHEN nr = 0 THEN coalesce(haben_seal_legacy_defaults() -> kind, '{}'::jsonb) ELSE '{}'::jsonb END;
  standard jsonb := '{}';
  unauswertbar text[] := '{}';
  v record;
  wert jsonb;
BEGIN
  FOR v IN SELECT DISTINCT p.key AS teil, c.key AS spalte, c.value #>> '{}' AS ausdruck
             FROM seals s
            CROSS JOIN LATERAL jsonb_each(teile) AS p
            CROSS JOIN LATERAL jsonb_each(p.value) AS c
            WHERE s.table_name = kind AND s.format = 0 AND jsonb_typeof(s.columns) = 'object' AND s.columns ? p.key
              AND NOT (s.columns -> p.key) ? c.key AND jsonb_typeof(c.value) = 'string'
            ORDER BY 1, 2 LOOP
    BEGIN
      EXECUTE format('SELECT to_jsonb(%s)', v.ausdruck) INTO wert;
    EXCEPTION WHEN OTHERS THEN
      RETURN QUERY SELECT 'sperre'::text, v.teil, NULL::text, NULL::bigint,
        format('Standardwert von %s.%s lässt sich nicht auswerten: %s', v.teil, v.spalte, SQLERRM);
      unauswertbar := unauswertbar || (v.teil || '.' || v.spalte);
      CONTINUE;
    END;
    IF wert IS NOT NULL THEN
      standard := standard || jsonb_build_object(v.teil || '.' || v.spalte, wert);
    END IF;
  END LOOP;

  -- Höchstens max_rows je Art von Befund: integrity.ts sagt „oder mehr“ je Art und Tabelle; eine gemeinsame Grenze für
  -- Siegel und Abgleich schnitte Befunde ab, ohne dass die Meldung es sagt
  RETURN QUERY
  SELECT b.art, kind, b.zeile, NULL::bigint, b.befund
    FROM (
  SELECT x.art, s.row_id::text AS zeile, x.befund, s.id AS siegel,
         row_number() OVER (PARTITION BY x.art ORDER BY s.id, x.befund) AS nr_je_art
    FROM seals s
    LEFT JOIN seal_documents d ON d.seal_id = s.id
    LEFT JOIN haben_seal_rows(kind) r ON r.id = s.row_id
   CROSS JOIN LATERAL (SELECT r.id IS NOT NULL AS da, coalesce(r.fest, false) AS fest,
                              CASE WHEN r.id IS NOT NULL OR nr = 0 THEN haben_seal_build(builder, s.row_id) END AS doc) z
   CROSS JOIN LATERAL (SELECT kind = 'asset_depreciations'
                              AND EXISTS (SELECT 1 FROM openbuch_anlagen_afa_storno o WHERE o.depreciation_id = s.row_id) AS ja) zurueck
   CROSS JOIN LATERAL (SELECT CASE WHEN zurueck.ja THEN z.doc - 'assets' ELSE z.doc END AS doc,
                              CASE WHEN zurueck.ja AND jsonb_typeof(s.columns) = 'object' THEN s.columns - 'assets' ELSE s.columns END AS columns,
                              CASE WHEN zurueck.ja AND pg_input_is_valid(d.body, 'jsonb')
                                   THEN CASE jsonb_typeof(d.body::jsonb) WHEN 'object' THEN (d.body::jsonb - 'assets')::text ELSE d.body END
                                   ELSE d.body END AS body) heute
   CROSS JOIN LATERAL (
     SELECT 'siegel'::text AS art, 'Versiegelter Datensatz fehlt'::text AS befund WHERE NOT z.da
     UNION ALL
     SELECT 'siegel', 'Festschreibung aufgehoben' WHERE z.da AND NOT z.fest
     UNION ALL
     SELECT 'siegel', 'Dokument zum Siegel fehlt' WHERE z.fest AND d.seal_id IS NULL
     UNION ALL
     SELECT 'siegel', 'Inhalt passt nicht zum Siegel' WHERE z.fest AND d.seal_id IS NOT NULL
        AND encode(sha256(convert_to(CASE WHEN nr = 0 THEN haben_seal_hashed(d.body, paths) ELSE d.body END, 'UTF8')), 'hex')
            IS DISTINCT FROM s.digest
     UNION ALL
     SELECT 'siegel', 'Inhalt zum Dokument fehlt' WHERE z.fest AND d.seal_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM haben_seal_refs(d.body, paths) q WHERE NOT EXISTS (SELECT 1 FROM seal_contents c WHERE c.sha256 = q))
     UNION ALL
     SELECT 'abgleich', 'Tabellen weichen vom Dokument ab' WHERE z.fest AND d.seal_id IS NOT NULL
        AND NOT haben_seal_matches(heute.body, heute.doc, nr, heute.columns)
     UNION ALL
     SELECT 'siegel', u.u FROM haben_seal_uncovered(heute.doc, heute.columns, teile, standard, unauswertbar) AS u(u) WHERE nr = 0
   ) x
   WHERE s.table_name = kind AND s.format = nr
    ) b
   WHERE b.nr_je_art <= max_rows
   ORDER BY b.siegel, b.art DESC, b.befund;
END;
$$;
