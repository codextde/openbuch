import { and, count, desc, eq, isNull, or, sql } from "drizzle-orm";
import { type BenachrichtigungArt, wegeVon } from "../../../openbuch/benachrichtigung/arten.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { benachrichtigungen as b } from "../../db/openbuch/benachrichtigung.ts";
import { ladeWahl } from "./wahl.ts";

export interface Meldung {
  art: BenachrichtigungArt;
  /** Kennzeichnet das Ereignis; dieselbe Person bekommt es nur einmal */
  schluessel: string;
  titel: string;
  text?: string;
  /** Seite in OpenBuch, die es zeigt */
  pfad: string;
}

const kurz = (text: string, laenge: number) => (text.length > laenge ? `${text.slice(0, laenge - 1).trimEnd()}…` : text);

/**
 * Merkt ein Ereignis für die Personen vor, auf den Wegen, die jede gewählt hat; hinaus geht es mit dem nächsten Lauf
 * (versand.ts). In der Transaktion des Aufrufers: Scheitert sein Schritt, erfährt niemand davon.
 */
export async function benachrichtige(q: Db | Tx, empfaenger: readonly string[], { art, schluessel, titel, text = "", pfad }: Meldung): Promise<void> {
  for (const userId of new Set(empfaenger)) {
    const wege = wegeVon((await ladeWahl(userId, q)).wege, art);
    if (!wege.app && !wege.mail && !wege.push) continue;
    await q
      .insert(b)
      .values({
        userId,
        art,
        schluessel,
        titel: kurz(titel.replace(/\s+/g, " "), 200),
        text: kurz(text, 500),
        pfad,
        inApp: wege.app,
        mailOffen: wege.mail,
        pushOffen: wege.push,
      })
      .onConflictDoNothing();
  }
}

/** So viele zeigt die Seite; ältere als 90 Tage löscht der Lauf */
const LISTE_MAX = 100;

export async function ladeBenachrichtigungen(userId: string, limit = LISTE_MAX) {
  return db
    .select({ id: b.id, art: b.art, titel: b.titel, text: b.text, pfad: b.pfad, erstelltAt: b.erstelltAt, gelesenAt: b.gelesenAt })
    .from(b)
    .where(and(eq(b.userId, userId), b.inApp))
    .orderBy(desc(b.erstelltAt), desc(b.id))
    .limit(limit);
}

export async function ungelesen(userId: string): Promise<number> {
  const [stand] = await db
    .select({ n: count() })
    .from(b)
    .where(and(eq(b.userId, userId), b.inApp, isNull(b.gelesenAt)));
  return stand?.n ?? 0;
}

/** Eine oder alle als gelesen; nur die eigenen */
export async function setzeGelesen(userId: string, id: string | null): Promise<void> {
  await db
    .update(b)
    .set({ gelesenAt: sql`now()` })
    .where(and(eq(b.userId, userId), isNull(b.gelesenAt), id ? eq(b.id, id) : undefined));
}

/** Was sich erledigt hat, etwa mit der Aufgabe: Alles, dessen Schlüssel so beginnt, geht nicht mehr hinaus und gilt als gelesen */
export async function erledigeMeldungen(q: Db | Tx, anfaenge: readonly string[]): Promise<void> {
  await q
    .update(b)
    .set({ gelesenAt: sql`coalesce(${b.gelesenAt}, now())`, mailOffen: false, pushOffen: false })
    .where(or(...anfaenge.map((anfang) => sql`starts_with(${b.schluessel}, ${anfang})`)));
}
