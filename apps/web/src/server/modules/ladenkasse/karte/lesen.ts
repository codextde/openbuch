import { and, eq, isNull, ne } from "drizzle-orm";
import { db, type Db, type Tx } from "../../../db/index.ts";
import { ladenkasseKartengeraete, ladenkasseKartenzahlungen } from "../../../db/openbuch/ladenkasse-karte.ts";
import { LadenkasseError } from "../fehler.ts";

export type KartengeraetRow = typeof ladenkasseKartengeraete.$inferSelect;
export type KartenzahlungRow = typeof ladenkasseKartenzahlungen.$inferSelect;

/** Das Kartengerät, das gerade zu dieser Kasse gehört */
export async function geraetDerKasse(kasseId: string, q: Db | Tx = db): Promise<KartengeraetRow | undefined> {
  const g = ladenkasseKartengeraete;
  const [row] = await q
    .select()
    .from(g)
    .where(and(eq(g.kasseId, kasseId), isNull(g.getrenntAm)));
  return row;
}

export async function ladeKartenzahlung(id: string, q: Db | Tx = db): Promise<KartenzahlungRow | undefined> {
  const [row] = await q.select().from(ladenkasseKartenzahlungen).where(eq(ladenkasseKartenzahlungen.id, id));
  return row;
}

/** Die Kartenzahlung eines Verkaufs, die läuft oder schon bezahlt ist */
export async function geltendeKartenzahlung(vorgangId: string, q: Db | Tx = db): Promise<KartenzahlungRow | undefined> {
  const z = ladenkasseKartenzahlungen;
  const [row] = await q
    .select()
    .from(z)
    .where(and(eq(z.vorgangId, vorgangId), ne(z.stand, "gescheitert")));
  return row;
}

/** Solange der Kunde am Gerät zahlt, ändert sich am Verkauf nichts; hat er bezahlt, geht er nur noch als Kartenzahlung aus */
export async function pruefeOhneKarte(tx: Tx, vorgangId: string): Promise<void> {
  const karte = await geltendeKartenzahlung(vorgangId, tx);
  if (karte?.stand === "laeuft") throw new LadenkasseError("Am Kartengerät läuft gerade die Zahlung. Brich sie erst ab.");
  if (karte) throw new LadenkasseError("Die Karte ist schon belastet. Lade die Seite neu, dann entsteht der Beleg.");
}
