import { and, eq, isNotNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { paymentRequests } from "../../db/openbuch/online-zahlung.ts";
import { fehlertext } from "../../fehlertext.ts";
import { allocate, allocateWithRest, AUTO_ZUORDNUNG_ACTOR } from "../bank/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { abrufen, syncActor } from "../zahlungsdienstleister/index.ts";
import { NICHT_ZUGEORDNET, zahlungenAuf } from "./rechnungsstand.ts";
import { erledigen, type Zahlung, ZAHLUNG_ACTOR } from "./zahlungen.ts";

/*
 * Eine Online-Zahlung ist erst gebucht, wenn ihr Umsatz im Konto des Zahlungsdienstleisters steht. Den bringt derselbe Abruf wie
 * bisher, die Gebühr als eigenen Umsatz. OpenBuch erkennt ihn an der Kennung, die der Anbieter zur Zahlung nennt, und bucht ihn
 * auf genau die Rechnung, für die der Kunde bezahlt hat; ein abgezogenes Skonto bucht es mit aus.
 */

/** Holt die Umsätze des Kontos, auf dem die Zahlung liegt; ohne Verbindung bleibt es beim Hinweis in den Einstellungen */
export async function umsaetzeHolen({ provider, accountId }: Pick<Zahlung, "provider" | "accountId">): Promise<void> {
  const c = schema.pspConnections;
  // Mollie kennt hier das Profil der Website, dort das Guthaben der Organisation: gleich ist nur der Anbieter
  const konto = provider === "mollie" ? undefined : eq(c.accountId, accountId);
  const verbindungen = await db
    .select({ id: c.id })
    .from(c)
    .where(and(eq(c.provider, provider), konto));
  for (const { id } of verbindungen) await abrufen(syncActor(provider), id);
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

/** Hält fest, warum eine Zahlung nicht gebucht ist; true, wenn das neu ist */
async function fehlerMerken({ id, bookingError }: Zahlung, fehler: string): Promise<boolean> {
  if (bookingError === fehler) return false;
  const t = paymentRequests;
  await withActor(ZAHLUNG_ACTOR, (tx) =>
    tx
      .update(t)
      .set({ bookingError: fehler, updatedAt: sql`now()` })
      .where(and(eq(t.id, id), NICHT_ZUGEORDNET)),
  );
  return true;
}

/**
 * Bucht die eine Zahlung. Geht es nicht, etwa weil die Rechnung inzwischen anders bezahlt ist, bleibt ihr Umsatz offen in der Bank,
 * der Grund steht an der Rechnung, und OpenBuch versucht es beim nächsten Lauf wieder. Bis der Umsatz zugeordnet ist, zählt die
 * Zahlung als eingegangen.
 */
async function buchen(zahlung: Zahlung): Promise<{ gebucht: boolean; fehler?: string }> {
  const umsatz = await umsatzZur(zahlung);
  if (!umsatz) return { gebucht: false };
  const gescheitert = async (meldung: string) => {
    const fehler = meldung.slice(0, 500);
    return { gebucht: false, ...((await fehlerMerken(zahlung, fehler)) ? { fehler } : {}) };
  };
  // Ein schon gemeldeter Monat verlangt eine berichtigte Meldung; das entscheidet eine Person (auto-zuordnung.ts)
  if (await periodReported(db, umsatz.bookingDate)) return gescheitert("Der Monat ist schon ans Finanzamt gemeldet. Ordne den Umsatz in der Bank von Hand zu.");
  try {
    await zuordnen(zahlung, umsatz);
  } catch (error) {
    // Ein gleichzeitiger Lauf war schneller
    if (!(await schonZugeordnet(umsatz.id))) return gescheitert(fehlertext(error));
  }
  return { gebucht: await erledigen(zahlung.id, "gebucht", { transactionId: umsatz.id }) };
}

/**
 * Schließt eingegangene Zahlungen ab, die inzwischen jemand zugeordnet hat: Ihr eigener Umsatz ist zugeordnet, oder auf der
 * Rechnung liegt entsprechend mehr Geld, etwa aus der Auszahlung eines Anbieters, dessen Umsätze OpenBuch nicht abruft.
 */
export async function zugeordneteErkennen(): Promise<number> {
  const offen = await db.select().from(paymentRequests).where(NICHT_ZUGEORDNET);
  if (offen.length === 0) return 0;
  const zahlungen = await zahlungenAuf([...new Set(offen.map((z) => z.invoiceId))]);
  const gebucht: boolean[] = [];
  for (const z of offen) {
    const umsatz = z.bookingRef ? await umsatzZur(z) : null;
    if (umsatz && (await schonZugeordnet(umsatz.id))) gebucht.push(await erledigen(z.id, "gebucht", { transactionId: umsatz.id }));
    // Ist der eigene Umsatz da und noch offen, stammt das Geld auf der Rechnung woandersher, etwa aus einer doppelten Überweisung
    else if (!umsatz && z.clearedFrom !== null && (zahlungen.get(z.invoiceId) ?? 0) >= z.clearedFrom - z.refunded) await erledigen(z.id, "zugeordnet");
  }
  return gebucht.filter(Boolean).length;
}

/** Bucht alle eingegangenen Zahlungen, deren Umsatz inzwischen da ist */
export async function zahlungenBuchen(): Promise<{ gebucht: number; fehler: string[] }> {
  const t = paymentRequests;
  const erkannt = await zugeordneteErkennen();
  const offen = await db
    .select()
    .from(t)
    .where(and(NICHT_ZUGEORDNET, isNotNull(t.bookingRef)))
    .orderBy(t.paidAt);
  const ergebnisse: Awaited<ReturnType<typeof buchen>>[] = [];
  for (const zahlung of offen) ergebnisse.push(await buchen(zahlung));
  return {
    gebucht: erkannt + ergebnisse.filter((e) => e.gebucht).length,
    fehler: ergebnisse.flatMap((e) => (e.fehler ? [`Online-Zahlung nicht gebucht: ${e.fehler}`] : [])),
  };
}
