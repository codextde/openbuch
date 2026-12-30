import { sql } from "drizzle-orm";

/*
 * Stornierte Anlagen, solche aus stornierten Belegen (BE-121) und deren nachträgliche Kosten bleiben als Zeilen stehen, zählen
 * aber in keiner Liste und keiner Auswertung. Die Tabellen stehen im Text: Bei einem Select aus nur einer Tabelle lässt Drizzle ihre Namen weg.
 */

/** Für sich storniert (../anlagen-storno.ts), der Beleg gilt weiter */
export const nichtEinzelnStorniert = sql`not exists (select 1 from openbuch_anlagen_storno gs where gs.asset_id = "assets"."id")`;

/** Bedingung für jeden Leser von `assets`: Weder die Anlage noch der Beleg, aus dem sie entstand, ist storniert */
export const imBestand = sql`${nichtEinzelnStorniert} and not exists (select 1 from document_cancellations storno where storno.document_id = "assets"."document_id")`;

/** Dasselbe für `asset_additions` */
export const nachtragGilt = sql`not exists (select 1 from document_cancellations storno where storno.document_id = "asset_additions"."document_id")`;
