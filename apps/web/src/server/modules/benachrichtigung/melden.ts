import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { type BenachrichtigungArt, wegeVon } from "../../../openbuch/benachrichtigung/arten.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { benachrichtigungen as b } from "../../db/openbuch/benachrichtigung.ts";
import type { Betrachter } from "../../rechte/betrachter.ts";
import { personen } from "./personen.ts";
import { ladeWahl } from "./wahl.ts";

export interface Meldung {
  art: BenachrichtigungArt;
  /** Kennzeichnet das Ereignis; dieselbe Person bekommt es nur einmal */
  schluessel: string;
  titel: string;
  text?: string;
  /** Seite in OpenBuch, die es zeigt; nur wer sie öffnen darf, erfährt davon */
  pfad: string;
}

const kurz = (text: string, laenge: number) => (text.length > laenge ? `${text.slice(0, laenge - 1).trimEnd()}…` : text);

/**
 * Merkt ein Ereignis für die Personen vor, auf den Wegen, die jede gewählt hat; hinaus geht es mit dem nächsten Lauf
 * (versand.ts). In der Transaktion des Aufrufers: Scheitert sein Schritt, erfährt niemand davon.
 */
export async function benachrichtige(q: Db | Tx, empfaenger: readonly string[], { art, schluessel, titel, text = "", pfad }: Meldung): Promise<void> {
  const erlaubt = (await personen(q)).filter((person) => empfaenger.includes(person.id) && person.oeffnet(pfad));
  for (const { id: userId } of erlaubt) {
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

/** Was jemand nicht mehr öffnen darf, weil er ein Recht verloren hat, fehlt auch in der Liste */
export async function ladeBenachrichtigungen({ id, oeffnet }: Betrachter) {
  const zeilen = await db
    .select({ id: b.id, art: b.art, titel: b.titel, text: b.text, pfad: b.pfad, erstelltAt: b.erstelltAt, gelesenAt: b.gelesenAt })
    .from(b)
    .where(and(eq(b.userId, id), b.inApp))
    .orderBy(desc(b.erstelltAt), desc(b.id))
    .limit(LISTE_MAX);
  return zeilen.filter(({ pfad }) => oeffnet(pfad));
}

export async function ungelesen({ id, oeffnet }: Betrachter): Promise<number> {
  const zeilen = await db
    .select({ pfad: b.pfad })
    .from(b)
    .where(and(eq(b.userId, id), b.inApp, isNull(b.gelesenAt)));
  return zeilen.filter(({ pfad }) => oeffnet(pfad)).length;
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
