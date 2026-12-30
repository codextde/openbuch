import type { Cents } from "@haben/core";
import { invoiceKindTitle, texts } from "@haben/dokumente";
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, type Tx } from "../../db/index.ts";
import { paymentRequests, type ZAHLUNG_ERLEDIGT, type Zahlungsanbieter } from "../../db/openbuch/online-zahlung.ts";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import { loadPortalSettings, portalOrigin } from "../kundenlinks/index.ts";
import { meldeBezahlt } from "./melden.ts";
import type { Zahlstand } from "./adapter.ts";
import { AnbieterError } from "./http.ts";
import { NICHT_ZUGEORDNET, zahlbar, type Zahlbar, zahlungenAuf } from "./rechnungsstand.ts";
import { ladeZugang, merkeFehler, type Zugang } from "./zugaenge.ts";

/*
 * Lebenslauf einer Online-Zahlung. Zuerst steht die Zeile in der Datenbank, dann entsteht die Zahlung beim Anbieter, mit der
 * Kennung der Zeile als Schlüssel gegen doppeltes Anlegen: Bricht dazwischen etwas ab, ergibt der nächste Klick dieselbe Zahlung.
 * Je Rechnung ist höchstens eine Seite zum Bezahlen offen (eindeutiger Index).
 *
 * Eine eingegangene Zahlung zählt, bis ihr Umsatz zugeordnet ist (`cleared`): So lange zahlt der Kunde diesen Betrag nicht noch
 * einmal, und das Mahnen ruht.
 */

export const ZAHLUNG_ACTOR = "system:online-zahlung";

export type Zahlung = typeof paymentRequests.$inferSelect;

/** Rechnung, Betrag oder Zahlung haben sich geändert, seit der Kunde die Seite geladen hat */
export class ZahlungVeraltetError extends UserError {}

/** So lange gilt die Seite zum Bezahlen; Stripe verlangt mindestens 30 Minuten */
const LAUFZEIT_MINUTEN = 60;
/** So lange darf ein abgebrochenes Anlegen mit derselben Kennung weitergehen, bevor eine neue Zahlung entsteht */
const FORTSETZEN_MINUTEN = 10;

const LAUFEND: Zahlung["status"][] = ["offen", "in_bearbeitung"];

export interface Beginn {
  linkId: string;
  invoiceId: string;
  provider: Zahlungsanbieter;
  /** Betrag, den die Seite gezeigt hat */
  betrag: Cents;
  /** Was nach der Seite insgesamt zu zahlen war; sonst bezahlte ein zweites Fenster statt derselben Rate gleich die nächste */
  offen: Cents;
}

/** Legt die Zahlung beim Anbieter an oder setzt die begonnene fort; Ergebnis ist die Seite zum Bezahlen */
export async function seiteZumBezahlen(b: Beginn): Promise<string> {
  const [stand, zugang] = await Promise.all([zahlbar(b.invoiceId), ladeZugang(b.provider)]);
  if (!zugang || stand?.betrag?.betrag !== b.betrag || stand.rest !== b.offen)
    throw new ZahlungVeraltetError("Die Rechnung lässt sich so nicht mehr online bezahlen.");
  const zahlungen = await zahlungenZur(b.invoiceId);
  const laufend = zahlungen.find((z) => z.status === "in_bearbeitung") ?? zahlungen.find((z) => z.status === "offen");
  const weiter = laufend && (await fortsetzen(laufend, zugang, stand));
  return weiter || beimAnbieter(await neueZahlung(b, zugang, stand), zugang, stand);
}

const passt = (z: Zahlung, { row }: Zugang, { betrag }: Zahlbar) =>
  z.provider === row.provider && z.accountId === row.accountId && z.amount === betrag!.betrag && z.discount === (betrag!.skonto?.abzug ?? 0);

/** Seite der schon begonnenen Zahlung; null, wenn eine neue her muss */
async function fortsetzen(laufend: Zahlung, zugang: Zugang, stand: Zahlbar): Promise<string | null> {
  if (!laufend.providerRef) {
    const frisch = Date.now() - laufend.createdAt.getTime() < FORTSETZEN_MINUTEN * 60_000;
    if (frisch && passt(laufend, zugang, stand)) return beimAnbieter(laufend, zugang, stand);
    await beenden(laufend, true);
    return null;
  }
  const { zahlung, url } = await abgleichen(laufend);
  if (zahlung.status === "bezahlt" || zahlung.status === "in_bearbeitung") throw new ZahlungVeraltetError("Zu dieser Rechnung läuft schon eine Zahlung.");
  if (zahlung.status !== "offen") return null;
  if (url && passt(zahlung, zugang, stand)) return url;
  await ersetzen(zahlung);
  return null;
}

/** Ob der Kunde den Betrag dieser Zahlung noch schuldet und ihn nicht schon über eine andere Seite bezahlt hat */
async function verlangt(z: Zahlung): Promise<boolean> {
  const [stand, zahlungen] = await Promise.all([zahlbar(z.invoiceId), zahlungenZur(z.invoiceId)]);
  if (!stand || stand.hindernis || stand.rest < z.amount + z.discount) return false;
  return !zahlungen.some((a) => a.id !== z.id && (a.status === "in_bearbeitung" || (a.paidAt !== null && a.paidAt >= z.createdAt)));
}

/**
 * Schließt offene Seiten zum Bezahlen, deren Rechnung den Betrag nicht mehr verlangt, etwa weil sie storniert, überwiesen oder
 * über eine andere Seite bezahlt ist. Hat der Kunde dort gerade doch bezahlt, gilt das.
 */
export async function ueberfluessigeBeenden(invoiceId?: string): Promise<void> {
  const t = paymentRequests;
  const offen = await db
    .select()
    .from(t)
    .where(and(eq(t.status, "offen"), isNotNull(t.providerRef), invoiceId ? eq(t.invoiceId, invoiceId) : undefined));
  const fehler: unknown[] = [];
  for (const z of offen) {
    try {
      if (await verlangt(z)) continue;
      const { zahlung } = await abgleichen(z);
      if (zahlung.status === "offen") await ersetzen(zahlung);
    } catch (error) {
      // Ist ein Anbieter nicht erreichbar, schließt OpenBuch die Seiten der anderen trotzdem
      fehler.push(error);
    }
  }
  if (fehler.length > 0) throw fehler[0];
}

/** Beendet eine offene Zahlung, damit eine andere beginnen kann. Geht das beim Anbieter nicht, bleibt sie unter Beobachtung */
async function ersetzen(zahlung: Zahlung): Promise<void> {
  const zugang = await zugangZu(zahlung);
  const zu = zugang ? await zugang.adapter.abbrechen(zugang.zugang, zahlung.providerRef!) : false;
  await beenden(zahlung, zu);
}

const beenden = (zahlung: Zahlung, settled: boolean) =>
  withActor(ZAHLUNG_ACTOR, (tx) =>
    tx
      .update(paymentRequests)
      .set({ status: "abgelaufen", settled, updatedAt: sql`now()` })
      .where(and(eq(paymentRequests.id, zahlung.id), eq(paymentRequests.status, zahlung.status))),
  );

async function neueZahlung(b: Beginn, { row }: Zugang, { betrag }: Zahlbar): Promise<Zahlung> {
  const [neu] = await withActor(ZAHLUNG_ACTOR, (tx) =>
    tx
      .insert(paymentRequests)
      .values({
        invoiceId: b.invoiceId,
        linkId: b.linkId,
        provider: b.provider,
        accountId: row.accountId,
        amount: betrag!.betrag,
        discount: betrag!.skonto?.abzug ?? 0,
        expiresAt: sql`now() + make_interval(mins => ${LAUFZEIT_MINUTEN})`,
      })
      .onConflictDoNothing()
      .returning(),
  );
  // Ein zweites Fenster war schneller: Mit derselben Zeile entsteht beim Anbieter dieselbe Zahlung
  const zahlung = neu ?? (await laufendeZahlung(b.invoiceId));
  if (zahlung?.status !== "offen" || zahlung.provider !== b.provider || zahlung.amount !== betrag!.betrag)
    throw new ZahlungVeraltetError("Zu dieser Rechnung läuft schon eine Zahlung.");
  return zahlung;
}

/** Zweite und weitere Zahlungen zur selben Rechnung bekommen einen Zähler; PayPal nimmt eine Rechnungsnummer nur einmal an */
async function kennung(zahlung: Zahlung, nummer: string): Promise<string> {
  const t = paymentRequests;
  const [row] = await db
    .select({ bisher: sql<string>`count(*)` })
    .from(t)
    .where(and(eq(t.invoiceId, zahlung.invoiceId), sql`${t.id} <> ${zahlung.id}`));
  const bisher = Number(row?.bisher);
  return bisher > 0 ? `${nummer}/${bisher + 1}` : nummer;
}

/** Adresse für Meldungen der Anbieter, unter dem Namen, den Kunden erreichen */
export const meldungsadresse = (origin: string, provider: Zahlungsanbieter) => `${origin}/api/eingang/zahlung/${provider}`;

async function beimAnbieter(zahlung: Zahlung, { adapter, zugang }: Zugang, { rechnung }: Zahlbar): Promise<string> {
  const origin = portalOrigin(await loadPortalSettings());
  const nummer = rechnung.number!;
  const auftrag = {
    id: zahlung.id,
    betrag: zahlung.amount,
    rechnungId: rechnung.id,
    nummer,
    kennung: await kennung(zahlung, nummer),
    bezeichnung: `${invoiceKindTitle(texts(rechnung.language), rechnung)} ${nummer}`,
    sprache: rechnung.language,
    zurueck: `${origin}/k/zurueck`,
    meldung: origin.startsWith("https://") ? meldungsadresse(origin, zahlung.provider) : null,
    ablauf: zahlung.expiresAt,
  };
  const { ref, url } = await adapter.anlegen(zugang, auftrag).catch(async (error: unknown) => {
    await anlegenGescheitert(zahlung, error);
    throw error;
  });
  assertWebadresse(url);
  const [angelegt] = await withActor(ZAHLUNG_ACTOR, (tx) =>
    tx
      .update(paymentRequests)
      .set({ providerRef: ref, updatedAt: sql`now()` })
      .where(and(eq(paymentRequests.id, zahlung.id), isNull(paymentRequests.providerRef)))
      .returning(),
  );
  if (angelegt && angelegt.status !== "offen") {
    await ersetzen(angelegt);
    throw new ZahlungVeraltetError("Zu dieser Rechnung läuft schon eine andere Zahlung.");
  }
  return url;
}

/** Lehnt der Anbieter ab, beginnt der nächste Klick von vorn; war er nur nicht erreichbar, geht es mit derselben Kennung weiter */
async function anlegenGescheitert(zahlung: Zahlung, error: unknown): Promise<void> {
  await merkeFehler(zahlung.provider, error);
  if (error instanceof AnbieterError && error.status >= 400 && error.status < 500) await beenden(zahlung, true);
}

/** Der Kunde wird nur an eine Webadresse geschickt, nie an ein anderes Schema */
function assertWebadresse(url: string): void {
  const { protocol } = new URL(url);
  const test = env().STRIPE_API_URL ?? env().MOLLIE_API_URL ?? env().PAYPAL_API_URL;
  if (protocol !== "https:" && !(protocol === "http:" && test)) throw new AnbieterError("Der Anbieter nennt eine ungültige Seite zum Bezahlen.", 0);
}

/** Zugang zum Konto der Zahlung; null, wenn es nicht mehr verbunden ist */
async function zugangZu(zahlung: Zahlung): Promise<Zugang | null> {
  const zugang = await ladeZugang(zahlung.provider);
  return zugang?.row.accountId === zahlung.accountId ? zugang : null;
}

async function laufendeZahlung(invoiceId: string): Promise<Zahlung | null> {
  const t = paymentRequests;
  const [row] = await db
    .select()
    .from(t)
    .where(and(eq(t.invoiceId, invoiceId), inArray(t.status, LAUFEND)))
    // Eine Zahlung in Bearbeitung zuerst: Sie zählt mehr als eine offene Seite
    .orderBy(t.status)
    .limit(1);
  return row ?? null;
}

/** Zahlungen zu einer Rechnung, die neueste zuerst */
export const zahlungenZur = (invoiceId: string): Promise<Zahlung[]> =>
  db.select().from(paymentRequests).where(eq(paymentRequests.invoiceId, invoiceId)).orderBy(desc(paymentRequests.createdAt));

export async function zahlungMit(provider: Zahlungsanbieter, ref: string): Promise<Zahlung | null> {
  const t = paymentRequests;
  const [row] = await db
    .select()
    .from(t)
    .where(and(eq(t.provider, provider), eq(t.providerRef, ref)));
  return row ?? null;
}

/**
 * Zahlungen, deren Ausgang beim Anbieter noch offen ist, und eingegangene, solange sie nicht zugeordnet sind: Sie können noch
 * erstattet oder zurückgebucht werden. Nach drei Tagen reicht dafür eine Frage am Tag. Eine Lastschrift ohne gültiges Mandat gibt
 * die Bank bis zu 13 Monate lang zurück (§ 676b Abs. 2 BGB).
 */
export const zuPruefende = (): Promise<Zahlung[]> => {
  const t = paymentRequests;
  return db
    .select()
    .from(t)
    .where(
      or(
        eq(t.settled, false),
        and(
          NICHT_ZUGEORDNET,
          or(
            sql`${t.paidAt} > now() - interval '3 days'`,
            and(sql`${t.paidAt} > now() - interval '13 months'`, sql`get_byte(uuid_send(${t.id}), 15) % 24 = extract(hour from now())`),
          ),
        ),
      ),
    )
    .orderBy(t.createdAt);
};

/** Holt den Stand beim Anbieter und übernimmt ihn. Zieht bei PayPal den Betrag ein, solange die Rechnung ihn noch verlangt */
export async function abgleichen(zahlung: Zahlung): Promise<{ zahlung: Zahlung; url: string | null; wurde: Zahlung["status"] | null }> {
  const zugang = await zugangZu(zahlung);
  if (!zugang || !zahlung.providerRef) return { zahlung, url: null, wurde: null };
  const einziehen = zahlung.status === "offen" && (await verlangt(zahlung));
  const stand = await zugang.adapter.stand(zugang.zugang, zahlung.providerRef, einziehen);
  const neu = await uebernehmen(zahlung.id, stand);
  if (neu.status === "bezahlt" && zahlung.status !== "bezahlt") {
    // Das Geld ist da, auch wenn die Nachricht darüber scheitert
    await meldeBezahlt(neu).catch((error: unknown) => console.error("Online-Zahlung melden", error));
  }
  return { zahlung: neu, url: stand.url, wurde: neu.status === zahlung.status ? null : neu.status };
}

type Aenderung = Partial<typeof paymentRequests.$inferInsert>;

/** Ganz erstattet oder zurückgebucht ist die Zahlung erledigt, und die Rechnung ist wieder offen */
const erstattung = ({ amount }: Zahlung, erstattet: Cents): Aenderung =>
  erstattet > 0 ? { refunded: erstattet, ...(erstattet >= amount ? { cleared: "erstattet" } : {}) } : {};

function nachDerZahlung(jetzt: Zahlung, stand: Zahlstand): Aenderung | null {
  const neu: Aenderung = {
    ...(!jetzt.bookingRef && stand.buchung ? { bookingRef: stand.buchung, method: stand.methode || jetzt.method } : {}),
    ...(jetzt.cleared === null && stand.erstattet > jetzt.refunded ? erstattung(jetzt, stand.erstattet) : {}),
  };
  return Object.keys(neu).length > 0 ? neu : null;
}

function aenderung(jetzt: Zahlung, stand: Zahlstand): Aenderung | null {
  if (jetzt.status === "bezahlt") return nachDerZahlung(jetzt, stand);
  const angaben = { method: stand.methode, bookingRef: stand.buchung, failure: stand.grund.slice(0, 300) };
  if (stand.status === "bezahlt") {
    if (stand.betrag !== jetzt.amount || stand.waehrung !== jetzt.currency) {
      throw new AnbieterError("Der Anbieter nennt einen anderen Betrag als die Rechnung. Prüf die Zahlung in deinem Konto dort.", 0);
    }
    return { ...angaben, status: "bezahlt", settled: true, paidAt: stand.bezahltAm ?? new Date(), ...erstattung(jetzt, stand.erstattet) };
  }
  const zu = stand.status === "abgelaufen" || stand.status === "fehlgeschlagen";
  // Eine ersetzte Zahlung kann der Kunde noch auslösen, aber ihre Seite öffnet OpenBuch nicht wieder
  if (!LAUFEND.includes(jetzt.status)) {
    if (stand.status === "in_bearbeitung") return { ...angaben, status: "in_bearbeitung", settled: false };
    return zu ? { ...angaben, settled: true } : null;
  }
  return stand.status === jetzt.status ? null : { ...angaben, status: stand.status, settled: zu };
}

/** Summe der Zahlungen auf der Rechnung, ab der auch diese zugeordnet sein muss, nach allen, die vor ihr eingegangen sind */
async function zugeordnetAb(tx: Tx, { invoiceId, amount }: Zahlung): Promise<Cents> {
  const t = paymentRequests;
  const [wartend] = await tx
    .select({ summe: sql<string>`coalesce(sum(${t.amount} - ${t.refunded}), 0)` })
    .from(t)
    .where(and(eq(t.invoiceId, invoiceId), NICHT_ZUGEORDNET));
  return ((await zahlungenAuf([invoiceId], tx)).get(invoiceId) ?? 0) + Number(wartend?.summe) + amount;
}

async function uebernehmen(id: string, stand: Zahlstand): Promise<Zahlung> {
  const t = paymentRequests;
  return withActor(ZAHLUNG_ACTOR, async (tx) => {
    const [jetzt] = await tx.select().from(t).where(eq(t.id, id)).for("update");
    const werte = aenderung(jetzt!, stand);
    if (!werte) return jetzt!;
    const [neu] = await tx
      .update(t)
      .set({ ...werte, ...(werte.status === "bezahlt" ? { clearedFrom: await zugeordnetAb(tx, jetzt!) } : {}), updatedAt: sql`now()` })
      .where(eq(t.id, id))
      .returning();
    return neu!;
  });
}

/** Schließt eine eingegangene Zahlung ab; false, wenn sie es schon war */
export async function erledigen(
  id: string,
  cleared: (typeof ZAHLUNG_ERLEDIGT)[number],
  { transactionId = null, actor = ZAHLUNG_ACTOR }: { transactionId?: string | null; actor?: string } = {},
): Promise<boolean> {
  const t = paymentRequests;
  const erledigt = await withActor(actor, (tx) =>
    tx
      .update(t)
      .set({ cleared, transactionId, bookingError: "", updatedAt: sql`now()` })
      .where(and(eq(t.id, id), NICHT_ZUGEORDNET))
      .returning({ id: t.id }),
  );
  return erledigt.length > 0;
}

/** Der Nutzer hat die Zahlung selbst gebucht oder erstattet, und OpenBuch konnte es nicht erkennen */
export async function alsZugeordnetMarkieren(actor: string, id: string): Promise<void> {
  if (!(await erledigen(id, "zugeordnet", { actor }))) throw new UserError("Diese Zahlung ist schon zugeordnet oder erstattet.");
}

/** Zahlungen, die niemand mehr verfolgen kann: ihr Zugang ist weg oder der Anbieter hat sich nie wieder gemeldet */
export async function verwaisteBeenden(): Promise<void> {
  const t = paymentRequests;
  await withActor(ZAHLUNG_ACTOR, async (tx) => {
    const verwaist = await tx
      .select({ id: t.id })
      .from(t)
      .where(
        and(
          eq(t.settled, false),
          or(and(isNull(t.providerRef), sql`${t.createdAt} < now() - interval '1 day'`), sql`${t.createdAt} < now() - interval '35 days'`),
        ),
      );
    if (verwaist.length === 0) return;
    const ids = verwaist.map((v) => v.id);
    await tx.update(t).set({ status: "abgelaufen", settled: true, updatedAt: sql`now()` }).where(inArray(t.id, ids));
  });
}
