import type { Cents, Millis, VerkaufsSteuer } from "@haben/core";
import { eq, max } from "drizzle-orm";
import type { Tx } from "../../../db/index.ts";
import { ladenkassePositionen, ladenkasseVorgaenge } from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";
import { today } from "../../../today.ts";
import { ladenbuch } from "../../bank/index.ts";
import { heutigerTag, steuerProblem } from "./kassentag.ts";
import { type Bediener, ladeKasse, offenerTag, offenerVorgang, type TagRow, type VorgangRow } from "./lesen.ts";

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

/** Neben einer echten Kasse verkauft keine Testkasse: Sonst ließe sich ein Verkauf als Test ausgeben */
export async function testkasseProblem(umgebung: string | null, q?: Tx): Promise<string | null> {
  if (umgebung === "echt") return null;
  const echte = await ladenbuch.laufendeLadenkasse(q);
  return echte ? `Deine Kasse „${echte.name}“ ist in Betrieb. Seitdem verkauft die Testkasse nichts mehr.` : null;
}

/** Beginnt einen Vorgang mit der nächsten Nummer der Kasse; nach sperreKasse */
export async function beginneVorgang(
  tx: Tx,
  bediener: Bediener,
  kasseId: string,
  werte: Pick<typeof ladenkasseVorgaenge.$inferInsert, "id" | "art" | "storniertId" | "rechnungId" | "notiz">,
  jetzt: Date,
): Promise<{ vorgang: VorgangRow; tag: TagRow }> {
  const { kasse, tse } = await ladeKasse(kasseId, tx);
  if (kasse.ausserBetriebAm) throw new LadenkasseError(`Die Kasse ${kasse.name} ist außer Betrieb.`);
  const offen = await offenerVorgang(kasseId, tx);
  if (offen) throw new LadenkasseError("An dieser Kasse läuft schon ein Verkauf. Schließe ihn erst ab.");
  const testproblem = await testkasseProblem(tse.umgebung, tx);
  if (testproblem) throw new LadenkasseError(testproblem);
  // Eine gezählte Differenz gehört zu dem Tag, den sie abschließt, auch nach Mitternacht
  const gezaehlterTag = werte.art === "differenz" ? await offenerTag(kasseId, tx) : undefined;
  const tag = gezaehlterTag ?? (await heutigerTag(tx, kasse, jetzt));
  const steuerproblem = werte.art === "verkauf" ? await steuerProblem(tag, today(jetzt), tx) : null;
  if (steuerproblem) throw new LadenkasseError(steuerproblem);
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
