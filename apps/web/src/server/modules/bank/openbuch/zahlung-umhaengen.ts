import type { Cents } from "@haben/core";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { umsatzBeleg } from "../../../db/openbuch/bankabgleich.ts";
import { mitSperrkonflikt } from "../../../db/sperrkonflikt.ts";
import { UserError } from "../../../errors.ts";
import { today } from "../../../today.ts";
import { periodReported } from "../../buchhaltung/index.ts";
import { reassignmentSources } from "../allocation-reassignment.ts";
import { reverseAllocationIn } from "../allocation-reversal.ts";
import { allocateIn } from "../allocation.ts";
import { lockTransaction } from "../payment-booking.ts";
import { openAmount } from "../verrechnung-abfragen.ts";
import { abbuchungenZuBelegen, belegeZuUmsaetzen, UMHAENGBAR } from "./zahlung-zum-beleg.ts";

/*
 * Was eine Person zu Abbuchung und Beleg sagt, und was daraus folgt: „Ja“ hält die Abbuchung für den Beleg fest, „Nein“ gibt sie
 * frei und fragt nie wieder. Ist sie schon als Kategorie gebucht, zieht sie in einem Schritt zum Beleg um.
 */

const NEU_LADEN = "Daran hat sich inzwischen etwas geändert. Lade die Seite neu.";

async function merke(tx: Tx, actor: string, transactionId: string, documentIds: readonly string[], gehoert: boolean): Promise<void> {
  const o = umsatzBeleg;
  await tx
    .insert(o)
    .values(documentIds.map((documentId) => ({ transactionId, documentId, gehoert, createdBy: actor })))
    .onConflictDoUpdate({
      target: [o.transactionId, o.documentId],
      set: { gehoert, createdBy: actor, createdAt: new Date() },
      setWhere: sql`${o.gehoert} <> ${gehoert}`,
    });
}

/** Sperren wie bei jeder Zuordnung: erst der Umsatz, dann die Belege, beides vor dem ersten Schreiben (Audit-Kette) */
async function sperren(tx: Tx, transactionId: string, documentIds: readonly string[]): Promise<void> {
  await lockTransaction(tx, transactionId);
  const d = schema.documents;
  await tx
    .select({ id: d.id })
    .from(d)
    .where(inArray(d.id, [...documentIds]))
    .orderBy(d.id)
    .for("update");
}

/** Hebt auf, was die Abbuchung als Kategorie bucht: am Tag der Buchung, in einem gemeldeten Zeitraum heute (#782) */
async function kategorieAufhebenIn(tx: Tx, transactionId: string): Promise<void> {
  const a = schema.allocations;
  const gebucht = await tx
    .select({ id: a.id, kind: a.kind, splitId: a.splitId, date: a.date, tag: schema.bankTransactions.bookingDate })
    .from(a)
    .innerJoin(schema.bankTransactions, eq(schema.bankTransactions.id, a.transactionId))
    .where(and(eq(a.transactionId, transactionId), isNull(a.reversesId), sql`not exists (select 1 from allocations r where r.reverses_id = ${a.id})`))
    .orderBy(a.createdAt, a.id);
  const umhaengbar = (kind: string) => (UMHAENGBAR as readonly string[]).includes(kind);
  const erledigt = new Set<string>();
  for (const z of gebucht.filter((g) => umhaengbar(g.kind))) {
    if (z.splitId && erledigt.has(z.splitId)) continue;
    if (z.splitId && gebucht.some((g) => g.splitId === z.splitId && !umhaengbar(g.kind)))
      throw new UserError("Die Abbuchung ist aufgeteilt. Hebe die Aufteilung im Bankabgleich auf und ordne sie dann neu zu.");
    const tag = z.date ?? z.tag;
    await reverseAllocationIn(tx, z.id, (await periodReported(tx, tag)) ? today() : tag);
    if (z.splitId) erledigt.add(z.splitId);
  }
}

/**
 * Ordnet die Abbuchung diesen Belegen zu, wenn alle gebucht sind und ihr offener Betrag genau ihre Summe ist; sonst bleibt sie offen
 * und bekommt den gewohnten Vorschlag, etwa mit Skonto. Jede aufgehobene Zuordnung gibt nur ihren eigenen Betrag wieder frei.
 */
export async function ordneBelegenZuIn(tx: Tx, transactionId: string, documentIds: readonly string[]): Promise<boolean> {
  const d = schema.documents;
  const belege = await tx
    .select({ id: d.id, status: d.status })
    .from(d)
    .where(inArray(d.id, [...documentIds]))
    .orderBy(d.id);
  if (belege.some((b) => b.status !== "gebucht")) return false;
  const { open } = await lockTransaction(tx, transactionId);
  const offen: { id: string; rest: Cents }[] = [];
  for (const { id } of belege) offen.push({ id, rest: await openAmount(id, tx) });
  if (offen.some((b) => b.rest <= 0) || offen.reduce((summe, b) => summe + b.rest, 0) !== -open) return false;
  const quellen = (await reassignmentSources(tx, transactionId)).flatMap((q) => (q.remaining < 0 ? [{ id: q.id as string | null, rest: -q.remaining }] : []));
  const nieZugeordnet = -open - quellen.reduce((summe, q) => summe + q.rest, 0);
  if (nieZugeordnet > 0) quellen.push({ id: null, rest: nieZugeordnet });
  for (const beleg of offen)
    for (const quelle of quellen) {
      const teil = Math.min(beleg.rest, quelle.rest);
      if (teil <= 0) continue;
      await allocateIn(tx, { kind: "document", transactionId, documentId: beleg.id, amount: -teil, reassignsId: quelle.id });
      beleg.rest -= teil;
      quelle.rest -= teil;
    }
  return true;
}

export const antwortSchema = z.object({ transactionId: z.uuid(), documentIds: z.array(z.uuid()).min(1).max(500), gehoert: z.boolean() });

/** „Gehört das zur Rechnung …?“; ein zweiter Klick auf dieselbe Antwort ändert nichts */
export async function beantworteZahlung(actor: string, { transactionId, documentIds, gehoert }: z.output<typeof antwortSchema>): Promise<void> {
  await mitSperrkonflikt(() =>
    withActor(actor, async (tx) => {
      await sperren(tx, transactionId, documentIds);
      const t = schema.bankTransactions;
      const umsaetze = await tx.select({ id: t.id, amount: t.amount }).from(t).where(eq(t.id, transactionId));
      const zahlung = (await belegeZuUmsaetzen(umsaetze, tx)).get(transactionId);
      const gezeigt = zahlung?.belege.map((b) => b.documentId) ?? [];
      if (gezeigt.length !== documentIds.length || !gezeigt.every((id) => documentIds.includes(id))) {
        const o = umsatzBeleg;
        const schon = await tx
          .select()
          .from(o)
          .where(and(eq(o.transactionId, transactionId), inArray(o.documentId, documentIds)));
        if (schon.length > 0 && schon.every((x) => x.gehoert === gehoert)) return;
        throw new UserError(NEU_LADEN);
      }
      await merke(tx, actor, transactionId, documentIds, gehoert);
      if (gehoert) await ordneBelegenZuIn(tx, transactionId, zahlung!.zusammen ? documentIds : documentIds.slice(0, 1));
    }),
  );
}

export const umhaengenSchema = z.object({ documentId: z.uuid(), transactionId: z.uuid() });

/**
 * Die Abbuchung gehört zu diesem Beleg, auch wenn sie schon als Kategorie gebucht ist: aufheben und neu zuordnen in einem Schritt.
 * `buchen` bucht den Beleg dazwischen; ungebucht bleibt sie bis dahin offen und wartet auf ihn.
 */
export async function haengeZahlungUmIn(
  tx: Tx,
  actor: string,
  { documentId, transactionId }: z.output<typeof umhaengenSchema>,
  buchen?: () => Promise<unknown>,
): Promise<void> {
  await sperren(tx, transactionId, [documentId]);
  const abbuchung = (await abbuchungenZuBelegen([documentId], tx)).get(documentId)?.find((x) => x.transactionId === transactionId);
  if (!abbuchung) throw new UserError(NEU_LADEN);
  const ziele = abbuchung.zusammen ? abbuchung.belege.map((b) => b.documentId) : [documentId];
  if (abbuchung.zusammen) await sperren(tx, transactionId, ziele);
  await kategorieAufhebenIn(tx, transactionId);
  await merke(tx, actor, transactionId, ziele, true);
  await buchen?.();
  await ordneBelegenZuIn(tx, transactionId, ziele);
}

export const haengeZahlungUm = (actor: string, input: z.output<typeof umhaengenSchema>): Promise<void> =>
  mitSperrkonflikt(() => withActor(actor, (tx) => haengeZahlungUmIn(tx, actor, input)));

/** „Gehört nicht dazu“ am Beleg: Danach fragt OpenBuch zu diesem Paar nicht mehr */
export async function zahlungGehoertNichtDazu(actor: string, { documentId, transactionId }: z.output<typeof umhaengenSchema>): Promise<void> {
  await mitSperrkonflikt(() =>
    withActor(actor, async (tx) => {
      await sperren(tx, transactionId, [documentId]);
      const gehoert = (await abbuchungenZuBelegen([documentId], tx)).get(documentId)?.some((x) => x.transactionId === transactionId);
      if (gehoert) await merke(tx, actor, transactionId, [documentId], false);
    }),
  );
}
