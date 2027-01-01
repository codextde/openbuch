// Umsätze nach eigenen Regeln ohne Klick buchen, wenn „Automatisch buchen“ an der Regel eingeschaltet ist (eigene-regeln.ts)

import { and, eq, isNull, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db, schema } from "../../db/index.ts";
import { bankRegeln, umsatzBeleg } from "../../db/openbuch/bankabgleich.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { ownAccounts } from "./accounts.ts";
import { type AutoLauf, type Meldung, zeitraumGemeldet } from "./auto-meldungen.ts";
import { unter, zugeordnet } from "./auto-umsaetze.ts";
import { AUTO_ZUORDNUNG_ACTOR } from "./auto-zuordnung-kennzeichen.ts";
import { bestaetigeVorschlaege, type NurWenn } from "./bestaetigen.ts";
import { eigeneRegeln } from "./eigene-regeln.ts";
import { externeHerkunft } from "./externe-herkunft.ts";
import { openItems } from "./offene-posten.ts";
import { listTransactions, UMSATZ_LISTENLIMIT } from "./transaction-list.ts";
import { mitHinweisen } from "./umsatzauswahl.ts";

/** Als Date fehlen die Mikrosekunden: Ein Umsatz kurz vor der Regel sähe gleich alt aus */
const genau = (spalte: AnyPgColumn) => sql<string>`to_char(${spalte} at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')`;

/**
 * Offene Umsätze, die eine Regel mit „Automatisch buchen“ trifft: ohne ausgeschlossene und stillgelegte Konten, ohne
 * Umsätze aus der REST-API und ohne solche, die schon einmal zugeordnet waren. Wer eine Zuordnung aufhebt oder antwortet, dass die
 * Zahlung nicht zum Beleg gehört, bucht sie selbst.
 * Was schon offen stand, als die Regel zuletzt gespeichert wurde, bleibt ein Vorschlag: „Neue Umsätze ohne Klick buchen“.
 */
async function treffer(kontoIds: readonly string[]) {
  const [regel, konten] = await Promise.all([eigeneRegeln(), ownAccounts()]);
  const zweck = new Map(konten.map((k) => [k.id, k]));
  const gefunden: (Awaited<ReturnType<typeof listTransactions>>[number] & { regelId: string })[] = [];
  // let: Blättern durch alle offenen Umsätze, je Abfrage höchstens eine Seite
  for (let offset = 0; ; offset += UMSATZ_LISTENLIMIT) {
    const seite = await listTransactions(kontoIds, "offen", "", undefined, offset);
    for (const u of seite) {
      const passend = u.open === u.amount ? regel(u, zweck.get(u.bankAccountId))?.regel : undefined;
      if (passend?.automatisch) gefunden.push({ ...u, regelId: passend.id });
    }
    if (seite.length < UMSATZ_LISTENLIMIT) break;
  }
  if (gefunden.length === 0) return { umsaetze: [], konten };
  const ids = gefunden.map((u) => u.id);
  const t = schema.bankTransactions;
  const [seit, angelegt, beruehrt, beantwortet, extern] = await Promise.all([
    db.select({ id: bankRegeln.id, am: genau(bankRegeln.updatedAt) }).from(bankRegeln),
    db
      .select({ id: t.id, am: genau(t.createdAt) })
      .from(t)
      .where(unter(t.id, ids)),
    db.selectDistinct({ id: schema.allocations.transactionId }).from(schema.allocations).where(unter(schema.allocations.transactionId, ids)),
    db.selectDistinct({ id: umsatzBeleg.transactionId }).from(umsatzBeleg).where(unter(umsatzBeleg.transactionId, ids)),
    externeHerkunft(ids),
  ]);
  const schonZugeordnet = new Set([...beruehrt, ...beantwortet].map((z) => z.id));
  const gespeichert = new Map(seit.map((r) => [r.id, r.am]));
  const importiert = new Map(angelegt.map((u) => [u.id, u.am]));
  const neu = (u: { id: string; regelId: string }) => importiert.get(u.id)! >= gespeichert.get(u.regelId)!;
  return { umsaetze: gefunden.filter((u) => neu(u) && !schonZugeordnet.has(u.id) && !extern.has(u.id)), konten };
}

const nurNachRegel: NurWenn = (zeile) => zeile !== undefined && "automatischNachRegel" in zeile && zeile.automatischNachRegel;

/** Jeder Umsatz in seiner eigenen Transaktion, über „Bestätigen“ mit neu berechnetem Vorschlag; Rechnung und Beleg gehen vor */
export async function nachRegelnBuchen(): Promise<AutoLauf> {
  // Läuft nach jedem Abruf und Import: Ohne eine solche Regel bleiben die offenen Umsätze ungelesen
  const [automatische] = await db
    .select({ id: bankRegeln.id })
    .from(bankRegeln)
    .where(and(eq(bankRegeln.aktiv, true), eq(bankRegeln.automatisch, true)))
    .limit(1);
  if (!automatische) return { gebucht: 0, meldungen: [] };
  const a = schema.bankAccounts;
  const aktiv = await db
    .select({ id: a.id })
    .from(a)
    .where(and(isNull(a.excludedAt), isNull(a.closedOn)));
  if (aktiv.length === 0) return { gebucht: 0, meldungen: [] };
  const { umsaetze, konten } = await treffer(aktiv.map((k) => k.id));
  if (umsaetze.length === 0) return { gebucht: 0, meldungen: [] };
  const mitVorschlag = await mitHinweisen(umsaetze, await openItems(), konten, konten);
  const meldungen: Meldung[] = [];
  const gebucht: number[] = [];
  // Der älteste zuerst, wie beim Buchen von Hand
  for (const umsatz of mitVorschlag.filter((zeile) => nurNachRegel(zeile, [])).toReversed()) {
    if (await periodReported(db, umsatz.bookingDate)) {
      meldungen.push(zeitraumGemeldet(umsatz));
      continue;
    }
    try {
      gebucht.push(await bestaetigeVorschlaege(AUTO_ZUORDNUNG_ACTOR, [umsatz.id], { nur: nurNachRegel }));
    } catch (error) {
      if (await zugeordnet([umsatz.id])) continue;
      meldungen.push({ umsatzId: umsatz.id, text: `Automatische Zuordnung nach Regel: ${error instanceof Error ? error.message : "Unbekannter Fehler"}` });
    }
  }
  return { gebucht: gebucht.reduce((summe, n) => summe + n, 0), meldungen };
}
