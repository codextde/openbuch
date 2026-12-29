import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { paymentRequests } from "../../db/openbuch/online-zahlung.ts";
import { fehlertext } from "../../fehlertext.ts";
import { allocate, allocateWithRest, AUTO_ZUORDNUNG_ACTOR } from "../bank/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { abrufen, syncActor } from "../zahlungsdienstleister/index.ts";
import { type Zahlung, ZAHLUNG_ACTOR } from "./zahlungen.ts";

/*
 * Eine Online-Zahlung ist erst gebucht, wenn ihr Umsatz im Konto des Zahlungsdienstleisters steht. Den bringt derselbe Abruf wie
 * bisher, die Gebühr als eigenen Umsatz. OpenBuch erkennt ihn an der Kennung, die der Anbieter zur Zahlung nennt, und bucht ihn
 * auf genau die Rechnung, für die der Kunde bezahlt hat; ein abgezogenes Skonto bucht es mit aus.
 */

/** Holt die Umsätze des Kontos, auf dem die Zahlung liegt; ohne Verbindung bleibt es beim Hinweis in den Einstellungen */
export async function umsaetzeHolen({ provider, accountId }: Pick<Zahlung, "provider" | "accountId">): Promise<void> {
  const c = schema.pspConnections;
  const [verbindung] = await db
    .select({ id: c.id })
    .from(c)
    .where(and(eq(c.provider, provider), eq(c.accountId, accountId)));
  if (verbindung) await abrufen(syncActor(provider), verbindung.id);
}

interface Umsatz {
  id: string;
  bookingDate: string;
  amount: number;
}

async function umsatzZur({ provider, bookingRef }: Zahlung): Promise<Umsatz | null> {
  const m = schema.importMovements;
  const t = schema.bankTransactions;
  const [row] = await db
    .select({ id: t.id, bookingDate: t.bookingDate, amount: t.amount })
    .from(m)
    .innerJoin(schema.importSources, eq(schema.importSources.id, m.sourceId))
    .innerJoin(t, eq(t.id, m.transactionId))
    .where(and(eq(schema.importSources.provider, provider), eq(m.sourceEventId, bookingRef!), eq(m.component, "main")));
  return row ?? null;
}

async function schonZugeordnet(transactionId: string): Promise<boolean> {
  const a = schema.allocations;
  const [row] = await db.select({ id: a.id }).from(a).where(eq(a.transactionId, transactionId)).limit(1);
  return row !== undefined;
}

function zuordnen({ invoiceId, discount }: Zahlung, { id: transactionId, amount }: Umsatz): Promise<void> {
  if (discount === 0) return allocate(AUTO_ZUORDNUNG_ACTOR, { kind: "invoice", transactionId, invoiceId, amount });
  return allocateWithRest(AUTO_ZUORDNUNG_ACTOR, { transactionId, target: { kind: "invoice", invoiceId }, rest: "skonto", restBetrag: discount });
}

/**
 * Bucht die eine Zahlung. Ist der Umsatz schon zugeordnet, etwa von Hand oder über die Rechnungsnummer, gilt das; geht es nicht,
 * weil die Rechnung inzwischen anders bezahlt ist, bleibt er offen in der Bank stehen. In beiden Fällen ist der Umsatz gefunden
 * und OpenBuch versucht es nicht noch einmal.
 */
async function buchen(zahlung: Zahlung): Promise<{ gebucht: boolean; fehler?: string }> {
  const umsatz = await umsatzZur(zahlung);
  if (!umsatz) return { gebucht: false };
  const fertig = async (fehler?: string) => {
    await withActor(ZAHLUNG_ACTOR, (tx) =>
      tx
        .update(paymentRequests)
        .set({ transactionId: umsatz.id, updatedAt: sql`now()` })
        .where(and(eq(paymentRequests.id, zahlung.id), isNull(paymentRequests.transactionId))),
    );
    return { gebucht: !fehler, ...(fehler ? { fehler } : {}) };
  };
  if (await schonZugeordnet(umsatz.id)) return fertig();
  // Ein schon gemeldeter Monat verlangt eine berichtigte Meldung; das entscheidet eine Person (auto-zuordnung.ts)
  if (await periodReported(db, umsatz.bookingDate)) return fertig("Der Monat ist schon ans Finanzamt gemeldet. Ordne den Umsatz in der Bank von Hand zu.");
  try {
    await zuordnen(zahlung, umsatz);
    return await fertig();
  } catch (error) {
    // Ein gleichzeitiger Lauf war schneller
    return fertig((await schonZugeordnet(umsatz.id)) ? undefined : fehlertext(error));
  }
}

/** Bucht alle bezahlten Zahlungen, deren Umsatz inzwischen da ist */
export async function zahlungenBuchen(): Promise<{ gebucht: number; fehler: string[] }> {
  const t = paymentRequests;
  const offen = await db
    .select()
    .from(t)
    .where(and(eq(t.status, "bezahlt"), isNull(t.transactionId), isNotNull(t.bookingRef)))
    .orderBy(desc(t.paidAt));
  const ergebnisse: Awaited<ReturnType<typeof buchen>>[] = [];
  for (const zahlung of offen) ergebnisse.push(await buchen(zahlung));
  return {
    gebucht: ergebnisse.filter((e) => e.gebucht).length,
    fehler: ergebnisse.flatMap((e) => (e.fehler ? [`Online-Zahlung nicht gebucht: ${e.fehler}`] : [])),
  };
}
