import { and, eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { shopGesehen } from "../../db/openbuch/shops.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";

/*
 * Was von einem Shop schon gelesen ist, über mehrere Abrufe hinweg: die Abdrucke der Bestellungen von ePages, und welche Zahlungen und
 * Erstattungen auf dem Verrechnungskonto stehen. Bestellungen und Zahlungen holt OpenBuch getrennt, jeder Abruf hat seinen eigenen Stand.
 */

export type Merkzettel = { shopId: string } | { pspConnectionId: string };

const g = shopGesehen;
const zu = (quelle: Merkzettel) => ("shopId" in quelle ? eq(g.shopId, quelle.shopId) : eq(g.pspConnectionId, quelle.pspConnectionId));

export async function gesehenLaden(quelle: Merkzettel): Promise<ReadonlyMap<string, string>> {
  const zeilen = await db.select({ bestellung: g.bestellung, abdruck: g.abdruck }).from(g).where(zu(quelle));
  return new Map(zeilen.map((z) => [z.bestellung, z.abdruck]));
}

/** PostgreSQL nimmt höchstens 65.535 Werte je Anweisung */
const JE_ANWEISUNG = 5_000;

export async function gesehenMerken(actor: string, quelle: Merkzettel, neu: ReadonlyMap<string, string> | undefined): Promise<void> {
  const offen = [...(neu ?? [])].map(([bestellung, abdruck]) => ({ ...quelle, bestellung, abdruck }));
  if (offen.length === 0) return;
  await withActor(actor, async (tx) => {
    while (offen.length > 0)
      await tx
        .insert(g)
        .values(offen.splice(0, JE_ANWEISUNG))
        .onConflictDoUpdate({ target: [g.shopId, g.pspConnectionId, g.bestellung], set: { abdruck: sql`excluded.abdruck` } });
  });
}

/** Der nächste Abruf liest wieder alles ab dem Stand */
export const gesehenVergessen = (tx: Tx, quelle: Merkzettel) => tx.delete(g).where(zu(quelle));

export interface BekannteBewegung {
  /** Kennung beim Shop, bei einer Erstattung mit „refund-“ davor */
  id: string;
  art: string;
  betrag: number;
}

/** Was von diesem Shop schon auf dem Verrechnungskonto steht, je Bestellung */
export async function bekannteBewegungen(provider: string, accountId: string): Promise<ReadonlyMap<string, readonly BekannteBewegung[]>> {
  const [m, s] = [schema.importMovements, schema.importSources];
  const zeilen = await db
    .select({ bestellung: sql<string>`${m.refs}->>'orderId'`, id: m.sourceEventId, art: m.kind, betrag: m.amount })
    .from(m)
    .innerJoin(s, eq(s.id, m.sourceId))
    .where(and(eq(s.provider, provider), eq(s.externalAccountId, accountId), eq(m.component, "main"), sql`${m.refs}->>'orderId' is not null`));
  const jeBestellung = new Map<string, BekannteBewegung[]>();
  for (const { bestellung, ...bewegung } of zeilen) jeBestellung.set(bestellung, [...(jeBestellung.get(bestellung) ?? []), bewegung]);
  return jeBestellung;
}

/** Die Verbindung zu diesem Konto beim Anbieter; je Konto gibt es nur eine. `abrufStart` ist der erste Tag, den sie überhaupt abruft */
export async function shopVerbindung(provider: string, accountId: string): Promise<{ id: string; abrufStart: string }> {
  const c = schema.pspConnections;
  const [verbindung] = await db
    .select({ id: c.id, abrufStart: c.abrufStart })
    .from(c)
    .where(and(eq(c.provider, provider), eq(c.accountId, accountId)));
  if (!verbindung) throw new ZahlungsdienstleisterError("Die Verbindung zum Shop gibt es nicht mehr.");
  return verbindung;
}
