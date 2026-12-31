// Abbuchungen eigener Überweisungen ohne Klick auf ihren Beleg buchen; derselbe Haken am Konto wie für Zahlungseingänge (auto-zuordnung.ts)

import { transactionHasReference } from "@haben/core";
import { and, isNull, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { type AutoLauf, type Meldung, zeitraumGemeldet } from "./auto-meldungen.ts";
import { unter, zugeordnet } from "./auto-umsaetze.ts";
import { AUTO_ZUORDNUNG_ACTOR } from "./auto-zuordnung-kennzeichen.ts";
import { bestaetigeVorschlaege, type NurWenn } from "./bestaetigen.ts";
import { externeHerkunft } from "./externe-herkunft.ts";
import { openItems } from "./offene-posten.ts";
import { listTransactions, UMSATZ_LISTENLIMIT } from "./transaction-list.ts";

/**
 * Der Vorschlag der Liste ist der Beleg, für den OpenBuch die Überweisung erzeugt hat: Der Umsatz nennt ihre Referenz
 * (End-to-End-ID, je Überweisung einmalig), und der Betrag ist der offene. Mit Skonto bleibt es ein Vorschlag.
 */
const eigeneUeberweisung: NurWenn = (zeile, items) => {
  const vorschlag = zeile?.bestaetigung;
  if (!zeile || !vorschlag || !("input" in vorschlag) || vorschlag.input.kind !== "document" || zeile.open !== zeile.amount) return false;
  const { documentId } = vorschlag.input;
  const beleg = items.find((i) => i.type === "document" && i.id === documentId);
  return beleg !== undefined && beleg.open === zeile.open && (beleg.references ?? []).some((r) => transactionHasReference(zeile, r));
};

/** Offene Abgänge der Konten, die eine Referenz offener Belege nennen, nie zugeordnet waren und nicht über die REST-API kamen */
async function kandidaten(kontoIds: readonly string[], belege?: ReadonlySet<string>) {
  const referenzen = (await openItems()).flatMap((i) => (i.type === "document" && (!belege || belege.has(i.id)) ? (i.references ?? []) : []));
  if (referenzen.length === 0) return [];
  const gefunden: Awaited<ReturnType<typeof listTransactions>> = [];
  // let: Blättern durch alle offenen Abgänge, je Abfrage höchstens eine Seite
  for (let offset = 0; ; offset += UMSATZ_LISTENLIMIT) {
    const seite = await listTransactions(kontoIds, "offen", { text: "", richtung: "abgang" }, undefined, offset);
    gefunden.push(...seite.filter((u) => referenzen.some((r) => transactionHasReference(u, r))));
    if (seite.length < UMSATZ_LISTENLIMIT) break;
  }
  const ids = gefunden.map((u) => u.id);
  if (ids.length === 0) return [];
  const [beruehrt, extern] = await Promise.all([
    db.selectDistinct({ id: schema.allocations.transactionId }).from(schema.allocations).where(unter(schema.allocations.transactionId, ids)),
    externeHerkunft(ids),
  ]);
  const schonZugeordnet = new Set(beruehrt.map((z) => z.id));
  // Die älteste zuerst, wie beim Buchen von Hand
  return gefunden.filter((u) => !schonZugeordnet.has(u.id) && !extern.has(u.id)).toReversed();
}

/** Jeder Umsatz in seiner eigenen Transaktion, über „Bestätigen“ mit neu berechnetem Vorschlag */
export async function ueberweisungenZuordnen(kontoIds: readonly string[], belege?: ReadonlySet<string>): Promise<AutoLauf> {
  const meldungen: Meldung[] = [];
  const gebucht: number[] = [];
  for (const umsatz of kontoIds.length > 0 ? await kandidaten(kontoIds, belege) : []) {
    if (await periodReported(db, umsatz.bookingDate)) {
      meldungen.push(zeitraumGemeldet(umsatz));
      continue;
    }
    try {
      gebucht.push(await bestaetigeVorschlaege(AUTO_ZUORDNUNG_ACTOR, [umsatz.id], { nur: eigeneUeberweisung }));
    } catch (error) {
      if (await zugeordnet([umsatz.id])) continue;
      meldungen.push({ umsatzId: umsatz.id, text: `Automatische Zuordnung der Überweisung: ${error instanceof Error ? error.message : "Unbekannter Fehler"}` });
    }
  }
  return { gebucht: gebucht.reduce((summe, n) => summe + n, 0), meldungen };
}

/**
 * Belege, die vor dem Buchen überwiesen wurden, auf jedem eigenen Konto: Die Zahlung gab jemand für genau diesen Beleg frei,
 * sie wartet nur auf seine Buchung. Ohne `documentId` alle gebuchten, deren Zahlung noch nicht zugeordnet ist.
 */
export async function vorabZahlungenZuordnen(documentId?: string): Promise<AutoLauf> {
  const belege = await db.execute<{ id: string }>(sql`
    select distinct d.id from openbuch_ueberweisungen u join documents d on d.id = u.document_id
     where u.art = 'beleg' and u.status = 'erzeugt' and d.status = 'gebucht' and d.locked_at > u.created_at
       and not exists (select 1 from allocations z where z.document_id = d.id)
       and ${documentId ? sql`d.id = ${documentId}` : sql`true`}`);
  if (belege.length === 0) return { gebucht: 0, meldungen: [] };
  const a = schema.bankAccounts;
  const konten = await db
    .select({ id: a.id })
    .from(a)
    .where(and(isNull(a.excludedAt), isNull(a.closedOn)));
  return ueberweisungenZuordnen(
    konten.map((k) => k.id),
    new Set(belege.map((b) => b.id)),
  );
}

/** Gleich nach dem Buchen; der Beleg ist dann schon gebucht, ein Fehler hier ändert daran nichts und der stündliche Lauf versucht es erneut */
export async function vorabZahlungZuordnen(documentId: string): Promise<void> {
  await vorabZahlungenZuordnen(documentId).catch((error) => console.error("Zahlung vor dem Buchen zuordnen", error));
}
