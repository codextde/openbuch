import { rateLimitKey } from "@speicherstadt/auth-security/ip";
import { eq, lt, sql } from "drizzle-orm";
import { clientIp } from "../../client-ip.ts";
import { db } from "../../db/index.ts";
import { portalAttempts } from "../../db/openbuch/kundenportal.ts";
import { portalHmac } from "./geheim.ts";

/*
 * Zähler gegen Ausprobieren, in der Datenbank, damit ein Neustart sie nicht zurücksetzt. Gezählt wird vor der Prüfung und in
 * einer Anweisung: Gleichzeitige Anfragen zählen so alle. Der Schlüssel ist ein HMAC, eine Adresse steht nirgends im Klartext.
 */

export interface Grenze {
  /** Wofür gezählt wird, etwa „ip“ oder „link“ */
  zweck: string;
  max: number;
  minuten: number;
}

/** Adresse des Anfragenden für die Zähler, bei IPv6 das Netz /64 */
export const anfrageIp = (request: Request) => rateLimitKey(clientIp(request) ?? "") ?? "unbekannt";

const schluessel = (grenze: Grenze, wert: string) => portalHmac(`versuche:${grenze.zweck}`, wert);

/** Zählt einen Versuch; false, sobald im Fenster mehr als `max` waren */
export async function versuchZaehlen(grenze: Grenze, wert: string): Promise<boolean> {
  const t = portalAttempts;
  const alt = sql`${t.windowStart} < now() - make_interval(mins => ${grenze.minuten})`;
  const [row] = await db
    .insert(t)
    .values({ key: schluessel(grenze, wert) })
    .onConflictDoUpdate({
      target: t.key,
      set: { count: sql`case when ${alt} then 1 else ${t.count} + 1 end`, windowStart: sql`case when ${alt} then now() else ${t.windowStart} end` },
    })
    .returning({ count: t.count });
  return row!.count <= grenze.max;
}

/** Nimmt einen gezählten Versuch zurück, wenn er richtig war */
export async function versuchErstatten(grenze: Grenze, wert: string): Promise<void> {
  const t = portalAttempts;
  await db
    .update(t)
    .set({ count: sql`greatest(${t.count} - 1, 0)` })
    .where(eq(t.key, schluessel(grenze, wert)));
}

export async function versucheLoeschen(grenze: Grenze, wert: string): Promise<void> {
  await db.delete(portalAttempts).where(eq(portalAttempts.key, schluessel(grenze, wert)));
}

/** Zähler, deren längstes Fenster vorbei ist */
export async function alteVersucheLoeschen(): Promise<void> {
  await db.delete(portalAttempts).where(lt(portalAttempts.windowStart, sql`now() - interval '31 days'`));
}
