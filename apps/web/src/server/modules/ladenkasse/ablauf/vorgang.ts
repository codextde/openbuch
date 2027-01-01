import type { Cents, Millis, VerkaufsSteuer } from "@haben/core";
import { eq, max } from "drizzle-orm";
import type { Tx } from "../../../db/index.ts";
import { ladenkassePositionen, ladenkasseVorgaenge } from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";
import { heutigerTag } from "./kassentag.ts";
import { type Bediener, ladeKasse, offenerVorgang, type TagRow, type VorgangRow } from "./lesen.ts";

/* Ein Vorgang der Kasse und seine Zeilen: gemeinsam für Verkäufe und alles, was in einem Schritt entsteht */

export interface Ware {
  artikelId: string | null;
  artikelnummer: string;
  gtin: string;
  text: string;
  einheit: string;
  einzelpreis: Cents;
  steuer: VerkaufsSteuer;
}

export interface NeuePosition extends Ware {
  id: string;
  menge: Millis;
  gvTyp: (typeof ladenkassePositionen.$inferInsert)["gvTyp"];
  gvName: string;
}

export async function schreibePositionen(
  tx: Tx,
  vorgangId: string,
  neue: readonly (Omit<NeuePosition, "steuer"> & { steuer: string; betrag: Cents })[],
  jetzt: Date,
) {
  const [hoechste] = await tx
    .select({ zeile: max(ladenkassePositionen.zeile) })
    .from(ladenkassePositionen)
    .where(eq(ladenkassePositionen.vorgangId, vorgangId));
  const davor = hoechste?.zeile ?? 0;
  await tx
    .insert(ladenkassePositionen)
    .values(neue.map((p, i) => ({ ...p, vorgangId, zeile: davor + i + 1, steuer: p.steuer as NeuePosition["steuer"], erfasstAm: jetzt })));
}

/** Beginnt einen Vorgang mit der nächsten Nummer der Kasse; nach sperreKasse */
export async function beginneVorgang(
  tx: Tx,
  bediener: Bediener,
  kasseId: string,
  werte: Pick<typeof ladenkasseVorgaenge.$inferInsert, "id" | "art" | "storniertId" | "rechnungId" | "notiz">,
  jetzt: Date,
): Promise<{ vorgang: VorgangRow; tag: TagRow }> {
  const { kasse } = await ladeKasse(kasseId, tx);
  if (kasse.ausserBetriebAm) throw new LadenkasseError(`Die Kasse ${kasse.name} ist außer Betrieb.`);
  const offen = await offenerVorgang(kasseId, tx);
  if (offen) throw new LadenkasseError("An dieser Kasse läuft schon ein Verkauf. Schließe ihn erst ab.");
  const tag = await heutigerTag(tx, kasse, jetzt);
  const [letzter] = await tx
    .select({ nummer: max(ladenkasseVorgaenge.nummer) })
    .from(ladenkasseVorgaenge)
    .where(eq(ladenkasseVorgaenge.kasseId, kasseId));
  const [vorgang] = await tx
    .insert(ladenkasseVorgaenge)
    .values({
      ...werte,
      kasseId,
      tagId: tag.id,
      tseId: kasse.tseId,
      nummer: (letzter?.nummer ?? 0) + 1,
      begonnenAm: jetzt,
      bedienerId: bediener.id,
      bediener: bediener.name,
    })
    .returning();
  return { vorgang: vorgang!, tag };
}
