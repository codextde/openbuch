import { and, desc, eq, gt, sql } from "drizzle-orm";
import { APP_ANMELDUNG } from "../../../openbuch/app/vertrag.ts";
import { geraetName } from "../../../openbuch/zugang/geraet.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { openbuchAnmeldungen } from "../../db/openbuch/protokoll.ts";
import { openbuchVertrauteBrowser as browser } from "../../db/openbuch/konto.ts";
import { ueberallAbmelden } from "../../konto-link.ts";

/* Eigene Sitzungen, vertraute Browser und letzte Anmeldungen ansehen und beenden */

const { session, userLogins } = schema;

export async function meineSitzungen(userId: string, aktuell: string) {
  const [sitzungen, vertraut, anmeldungen] = await Promise.all([
    db
      .select({ id: session.id, seit: session.createdAt, zuletzt: session.updatedAt, userAgent: session.userAgent })
      .from(session)
      // Die Web-Ansicht der OpenBuch-App steht als Gerät da und endet mit ihm
      .where(and(eq(session.userId, userId), gt(session.expiresAt, sql`now()`), sql`${session.loginMethod} is distinct from ${APP_ANMELDUNG}`))
      .orderBy(desc(session.updatedAt)),
    db
      .select({ id: browser.id, geraet: browser.geraet, seit: browser.erstelltAt, zuletzt: browser.zuletztAt, bis: browser.ablaufAt })
      .from(browser)
      .where(and(eq(browser.userId, userId), gt(browser.ablaufAt, sql`now()`)))
      .orderBy(desc(browser.zuletztAt)),
    db
      .select({ id: userLogins.id, am: userLogins.at, art: userLogins.method, geraet: openbuchAnmeldungen.geraet })
      .from(userLogins)
      .leftJoin(openbuchAnmeldungen, eq(openbuchAnmeldungen.id, userLogins.id))
      .where(eq(userLogins.userId, userId))
      .orderBy(desc(userLogins.at), desc(userLogins.id))
      .limit(10),
  ]);
  return {
    sitzungen: sitzungen
      .map(({ userAgent, ...rest }) => ({ ...rest, geraet: geraetName(userAgent) || "Unbekanntes Gerät", aktuell: rest.id === aktuell }))
      .sort((a, b) => Number(b.aktuell) - Number(a.aktuell)),
    vertraut,
    anmeldungen: anmeldungen.map(({ geraet, ...rest }) => ({ ...rest, geraet: geraet ?? "" })),
  };
}

export async function beendeSitzung(userId: string, id: string): Promise<void> {
  await db.delete(session).where(and(eq(session.id, id), eq(session.userId, userId)));
}

export async function vergissBrowser(userId: string, id: string): Promise<void> {
  await withActor(userId, (tx) => tx.delete(browser).where(and(eq(browser.id, id), eq(browser.userId, userId))));
}

export async function meldeUeberallAb(userId: string): Promise<void> {
  await withActor(userId, (tx) => ueberallAbmelden(tx, userId));
}
