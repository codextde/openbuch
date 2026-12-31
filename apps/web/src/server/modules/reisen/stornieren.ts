import { formatEuro } from "@haben/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { posten, postenBewegungen } from "../../db/openbuch/posten.ts";
import { reiseAuslagen, reiseBelege, reisen, reiseStornos } from "../../db/openbuch/reisen.ts";
import { lockCash, storniereBelegzahlungIn } from "../bank/index.ts";
import { datumGesperrt, openBooks, postReversalOf } from "../buchhaltung/index.ts";
import { postenBewegung, postenBewegungenVon } from "../posten/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { nurEineErzeugung } from "../zahlungen/index.ts";
import { type Reisezeile, sperreReisen } from "./buchen.ts";
import { stornoSchema } from "./eingabe.ts";
import { ReisenError } from "./fehler.ts";
import { reiseSichtbar } from "./person.ts";
import { ueberweisungZuruecknehmen } from "./ueberweisen.ts";

/*
 * Storno einer gebuchten Reise: Buchungen, Auslagen und Posten gehen zusammen zurück; was ausgezahlt ist, muss vorher aufgehoben sein. Die
 * Gegenbuchung steht am Tag der Buchung. Ist der gesperrt, etwa weil das Jahr abgeschlossen ist, steht sie nach Rückfrage am Tag des Stornos.
 */

type Storno = z.input<typeof stornoSchema>;

export const reiseStornieren = (actor: string, eingabe: Storno, heute: string): Promise<void> =>
  withActor(actor, async (tx) => {
    await stornierenIn(tx, actor, stornoSchema.parse(eingabe), heute);
  });

/** Storniert und legt dieselben Angaben als neuen Entwurf an, der die stornierte Reise ersetzt */
export const reiseKorrigieren = (actor: string, eingabe: Storno, heute: string): Promise<{ id: string }> =>
  withActor(actor, async (tx) => {
    const alt = await stornierenIn(tx, actor, stornoSchema.parse(eingabe), heute);
    const { reisender, employeeId, gbrPartnerNumber, name, ziel, anlass, notiz, beginn, ende, angaben, abrechnung, gesamt, kost1Id } = alt;
    const id = crypto.randomUUID();
    const person = { reisender, employeeId, gbrPartnerNumber, name };
    await tx
      .insert(reisen)
      .values({ id, ...person, ziel, anlass, notiz, beginn, ende, angaben, abrechnung, gesamt, kost1Id, ersetztId: alt.id, createdBy: actor });
    const belege = await tx
      .select({ documentId: reiseBelege.documentId, ausgelegt: reiseBelege.ausgelegt, bezahltAm: reiseBelege.bezahltAm })
      .from(reiseBelege)
      .where(eq(reiseBelege.reiseId, alt.id));
    if (belege.length > 0) await tx.insert(reiseBelege).values(belege.map((b) => ({ reiseId: id, ...b })));
    return { id };
  });

const buchungenDer = (q: Db | Tx, reiseId: string) => {
  const e = schema.journalEntries;
  return q
    .select({ id: e.id, datum: e.date })
    .from(e)
    .where(and(eq(e.sourceType, "reise"), eq(e.sourceId, reiseId), isNull(e.reversesId)))
    .orderBy(asc(e.date));
};

const auslagenDer = (q: Db | Tx, reiseId: string) =>
  q
    .select({ id: reiseAuslagen.belegzahlungId, datum: belegzahlungen.date })
    .from(reiseAuslagen)
    .innerJoin(belegzahlungen, eq(belegzahlungen.id, reiseAuslagen.belegzahlungId))
    .where(eq(reiseAuslagen.reiseId, reiseId));

/** Warum sich am Tag einer Buchung der Reise nichts mehr gegenbuchen lässt; null, wenn alle Tage offen sind */
export async function stornoGesperrt(reiseId: string, q: Db | Tx = db): Promise<string | null> {
  const books = await loadCompany(q);
  const tage = [...(await buchungenDer(q, reiseId)), ...(await auslagenDer(q, reiseId))].map((x) => x.datum);
  const gruende = await Promise.all([...new Set(tage)].sort().map((tag) => datumGesperrt(q, books, tag, true)));
  return gruende.find((g) => g !== null) ?? null;
}

async function stornierenIn(tx: Tx, actor: string, { id, grund, amHeutigenTag }: z.output<typeof stornoSchema>, heute: string): Promise<Reisezeile> {
  await sperreReisen(tx);
  // Dieselbe Reihenfolge wie bei der Auszahlung (ueberweisen.ts): Überweisungen, Kasse, dann der Posten
  await nurEineErzeugung(tx);
  await lockCash(tx);
  const [r] = await tx.select().from(reisen).where(eq(reisen.id, id));
  if (!r?.gebuchtAt || !reiseSichtbar(r.reisender)) throw new ReisenError("Die Reise gibt es nicht.");
  const [schon] = await tx.select({ id: reiseStornos.id }).from(reiseStornos).where(eq(reiseStornos.reiseId, id));
  if (schon) throw new ReisenError("Die Reise ist schon storniert.");
  const gesperrt = await stornoGesperrt(id, tx);
  if (gesperrt && !amHeutigenTag) throw new ReisenError(`${gesperrt} Bestätige, dass die Gegenbuchung am heutigen Tag stehen soll.`);
  const [p] = await tx.select({ id: posten.id }).from(posten).where(eq(posten.reiseId, id)).for("update");
  if (p) await auszahlungPruefen(tx, p.id);
  await ueberweisungZuruecknehmen(tx, id);
  await tx.insert(reiseStornos).values({ reiseId: id, grund, createdBy: actor });
  const books = await openBooks(tx);
  const stornotag = async (datum: string) => ((await datumGesperrt(tx, books, datum, true)) ? heute : datum);
  for (const buchung of await buchungenDer(tx, id)) {
    const datum = await stornotag(buchung.datum);
    await bewegungZurueck(tx, buchung.id, await postReversalOf(tx, books, buchung.id, undefined, datum), datum);
  }
  // Am Tag der Zahlung wie die Reise selbst: Sonst stünde die Auslage nach einer Korrektur im neuen Jahr zweimal in der EÜR des alten
  for (const auslage of await auslagenDer(tx, id)) await storniereBelegzahlungIn(tx, actor, auslage.id, await stornotag(auslage.datum));
  return r;
}

async function auszahlungPruefen(tx: Tx, postenId: string): Promise<void> {
  const zahlungen = (await postenBewegungenVon(postenId, tx)).filter((b) => b.quelle === "bank" || b.quelle === "kasse");
  const ausgezahlt = zahlungen.reduce((s, b) => s - b.betrag, 0);
  if (ausgezahlt !== 0) throw new ReisenError(`Davon sind schon ${formatEuro(ausgezahlt)} ausgezahlt. Hebe zuerst die Zahlung in Bank oder Kasse auf.`);
}

/** Die Gegenbuchung bewegt auch den Posten der beschäftigten Person zurück */
async function bewegungZurueck(tx: Tx, journalEntryId: string, gegenbuchung: string, datum: string): Promise<void> {
  const b = postenBewegungen;
  const [zeile] = await tx.select().from(b).where(eq(b.journalEntryId, journalEntryId));
  if (!zeile) return;
  const { postenId, betrag, id: reversesId } = zeile;
  await postenBewegung(tx, { postenId }, { journalEntryId: gegenbuchung, datum, betrag: -betrag!, text: "Storno", reversesId });
}
