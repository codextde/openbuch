import { eq, lt, sql } from "drizzle-orm";
import { db } from "../../../db/index.ts";
import { abrufStoerungen as t } from "../../../db/openbuch/handy.ts";
import { loadInboxSettings } from "../inbox-einstellungen.ts";

/** Postfach, aus dem Belege kommen, und Versand der Belege an die Kanzlei */
type Quelle = "postfach" | "kanzleiversand";

/**
 * Zählt für die Benachrichtigung „Abruf gescheitert“, wie oft der Abruf des Postfachs nacheinander scheiterte. Nur ein Lauf, dem
 * Mails entgingen, ist gescheitert: Ließ sich danach eine Mail nicht verschieben oder löschen, sind ihre Belege da. Wer in derselben
 * halben Stunde mehrmals „Jetzt abrufen“ klickt, zählt einmal.
 */
export async function merkeAbruf(gescheitert: boolean, am: Date, quelle: Quelle = "postfach"): Promise<void> {
  if (!gescheitert) return void (await db.delete(t).where(eq(t.quelle, quelle)));
  await db
    .insert(t)
    .values({ quelle, seitAt: am, zuletztAt: am, versuche: 1 })
    .onConflictDoUpdate({
      target: t.quelle,
      set: { versuche: sql`${t.versuche} + 1`, zuletztAt: am },
      setWhere: lt(t.zuletztAt, new Date(am.getTime() - 30 * 60_000)),
    });
}

/** Seit wann der Abruf scheitert, ab so vielen Fehlversuchen nacheinander; ohne eingeschaltetes Postfach nie */
export async function abrufGestoertSeit(mindestens: number): Promise<Date | null> {
  if (!(await loadInboxSettings())?.enabled) await merkeAbruf(false, new Date());
  return gestoertSeit("postfach", mindestens);
}

export async function gestoertSeit(quelle: Quelle, mindestens: number): Promise<Date | null> {
  const [zeile] = await db.select({ seit: t.seitAt, versuche: t.versuche }).from(t).where(eq(t.quelle, quelle));
  return zeile && zeile.versuche >= mindestens ? zeile.seit : null;
}
