import { and, eq, isNotNull, lt, sql } from "drizzle-orm";
import { geraetName } from "../openbuch/zugang/geraet.ts";
import { withActor } from "./db/actor.ts";
import { db, type Tx } from "./db/index.ts";
import { openbuchAnmeldungen, openbuchSicherheit } from "./db/openbuch/protokoll.ts";

/*
 * Gerät je Anmeldung, die IP-Adresse nur, wenn ein Inhaber sie einschaltet, und dann höchstens 90 Tage (Art. 5 Abs. 1
 * Buchst. c und e DSGVO).
 */

export const IP_TAGE = 90;

/** Aus der neuen Sitzung von Better Auth; die Adresse hat handleAuth ermittelt (client-ip.ts) */
export interface Herkunft {
  userAgent?: string | null;
  ipAddress?: string | null;
}

const speichertIp = async (q: Pick<Tx, "select">): Promise<boolean> => {
  const [row] = await q.select({ an: openbuchSicherheit.ipSpeichern }).from(openbuchSicherheit).where(eq(openbuchSicherheit.id, 1));
  return row?.an ?? false;
};

export async function geraetFesthalten(tx: Tx, id: number, userId: string, { userAgent, ipAddress }: Herkunft): Promise<void> {
  const ip = ipAddress && (await speichertIp(tx)) ? ipAddress.slice(0, 60) : null;
  await tx.insert(openbuchAnmeldungen).values({ id, userId, geraet: geraetName(userAgent), ip });
}

export const ipSpeichern = () => speichertIp(db);

/** Ausschalten löscht auch die schon gespeicherten Adressen */
export async function setzeIpSpeichern(actor: string, an: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    await tx
      .insert(openbuchSicherheit)
      .values({ id: 1, ipSpeichern: an })
      .onConflictDoUpdate({ target: openbuchSicherheit.id, set: { ipSpeichern: an } });
    if (!an) await tx.update(openbuchAnmeldungen).set({ ip: null }).where(isNotNull(openbuchAnmeldungen.ip));
  });
}

/** Stündlich: Adressen nach Ablauf der Frist löschen */
export async function alteAdressenLoeschen(): Promise<number> {
  const rows = await db
    .update(openbuchAnmeldungen)
    .set({ ip: null })
    .where(and(isNotNull(openbuchAnmeldungen.ip), lt(openbuchAnmeldungen.erstelltAt, sql`now() - ${`${IP_TAGE} days`}::interval`)))
    .returning({ id: openbuchAnmeldungen.id });
  return rows.length;
}
