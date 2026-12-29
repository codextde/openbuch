import { sql } from "drizzle-orm";

/*
 * Anlagen und nachträgliche Kosten aus stornierten Belegen (BE-121) bleiben als Zeilen stehen, zählen aber in keiner Liste
 * und keiner Auswertung. Die Tabellen stehen im Text: Bei einem Select aus nur einer Tabelle lässt Drizzle ihre Namen weg.
 */

/** Bedingung für jeden Leser von `assets`: Der Beleg, aus dem die Anlage entstand, gilt noch */
export const imBestand = sql`not exists (select 1 from document_cancellations storno where storno.document_id = "assets"."document_id")`;

/** Dasselbe für `asset_additions` */
export const nachtragGilt = sql`not exists (select 1 from document_cancellations storno where storno.document_id = "asset_additions"."document_id")`;
