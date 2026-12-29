import { inArray, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";

/*
 * Was im Anlagenverzeichnis gilt: Stornierte Anlagen und zurückgenommene AfA bleiben in der Datenbank stehen, zählen aber
 * nirgends mehr. Die Tabellen stehen im Text, weil Drizzle bei einem Select aus nur einer Tabelle ihre Namen weglässt.
 */

/** Bedingung für Abfragen aus `assets`: nicht storniert */
export const anlageGilt = sql`not exists (select 1 from openbuch_anlagen_storno gs where gs.asset_id = "assets"."id")`;

/** Bedingung für Abfragen aus `asset_depreciations`: nicht zurückgenommen */
export const afaGilt = sql`not exists (select 1 from openbuch_anlagen_afa_storno gs where gs.depreciation_id = "asset_depreciations"."id")`;

/**
 * Anlagen, für die je eine AfA gebucht war, auch wenn sie inzwischen zurückgenommen ist: Das Siegel hält ihre Grundlagen
 * fest (haben_reject_booked_asset). Ein Fehler darin lässt sich nur mit Storno und neuer Erfassung berichtigen.
 */
export async function versiegelteAnlagen(ids: string[], q: Db | Tx = db): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const d = schema.assetDepreciations;
  return new Set((await q.selectDistinct({ id: d.assetId }).from(d).where(inArray(d.assetId, ids))).map((r) => r.id));
}
