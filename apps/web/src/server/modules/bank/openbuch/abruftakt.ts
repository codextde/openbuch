import { and, gt, lte } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { bankabruf } from "../../../db/openbuch/benachrichtigung.ts";
import type { Abruftakt } from "../../../../lib/abruftakt.ts";

const STUNDE = 60 * 60 * 1000;

/**
 * Mindestabstand zweier Abrufe von selbst, vom Beginn des einen zum Beginn des nächsten. Der Zeitplan läuft stündlich, aber nicht auf
 * die Minute genau: Ohne die halbe Stunde Luft käme jeder zweite Abruf erst eine Stunde später.
 */
const ABSTAND: Record<Abruftakt, number> = { 1: 20 * STUNDE, 2: 11.5 * STUNDE, 4: 5.5 * STUNDE };
/** Ohne den Nutzer gibt die Bank Umsätze höchstens so oft in 24 Stunden heraus (Art. 36 Abs. 5 Buchst. b der Delegierten Verordnung (EU) 2018/389) */
const HOECHSTENS_AM_TAG = 4;

export async function ladeAbruftakt(): Promise<Abruftakt> {
  const [zeile] = await db.select({ jeTag: bankabruf.jeTag }).from(bankabruf);
  return zeile?.jeTag ?? 1;
}

interface Verbindung {
  id: string;
  /** Ende des letzten Abrufs, auch eines gescheiterten */
  lastSyncAt: Date | null;
}

/** Ob der Zeitplan eine Verbindung jetzt abrufen darf. Von Hand zählt für den Abstand mit, für die Grenze der Bank nicht: Da ist der Nutzer dabei */
export async function abrufplan(now: Date): Promise<(verbindung: Verbindung) => boolean> {
  const abstand = ABSTAND[await ladeAbruftakt()];
  const { verbindungId, ausloeser, gestartetAm } = schema.abrufLaeufe;
  const laeufe = await db
    .select({ id: verbindungId, ausloeser, beginn: gestartetAm })
    .from(schema.abrufLaeufe)
    .where(and(gt(gestartetAm, new Date(now.getTime() - 24 * STUNDE)), lte(gestartetAm, now)));
  return ({ id, lastSyncAt }) => {
    const eigene = laeufe.filter((lauf) => lauf.id === id);
    if (eigene.filter((lauf) => lauf.ausloeser === "zeitplan").length >= HOECHSTENS_AM_TAG) return false;
    if (!lastSyncAt) return true;
    const ende = lastSyncAt.getTime();
    // Der Lauf, der zuletzt endete; ohne Eintrag im Abrufprotokoll zählt das Ende
    const beginn = eigene.map((lauf) => lauf.beginn.getTime()).filter((am) => am <= ende && ende - am < STUNDE);
    return now.getTime() - (beginn.length > 0 ? Math.max(...beginn) : ende) >= abstand;
  };
}

export async function speichereAbruftakt(actor: string, jeTag: Abruftakt): Promise<void> {
  await withActor(actor, (tx) => tx.insert(bankabruf).values({ id: 1, jeTag }).onConflictDoUpdate({ target: bankabruf.id, set: { jeTag } }));
}
