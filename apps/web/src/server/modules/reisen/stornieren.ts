import { formatEuro } from "@haben/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { posten, postenBewegungen } from "../../db/openbuch/posten.ts";
import { reiseAuslagen, reiseBelege, reisen, reiseStornos } from "../../db/openbuch/reisen.ts";
import { storniereBelegzahlungIn } from "../bank/index.ts";
import { openBooks, postReversalOf } from "../buchhaltung/index.ts";
import { postenBewegung, postenBewegungenVon } from "../posten/index.ts";
import { type Reisezeile, sperreReisen } from "./buchen.ts";
import { stornoSchema } from "./eingabe.ts";
import { ReisenError } from "./fehler.ts";
import { reiseSichtbar } from "./person.ts";
import { ueberweisungZuruecknehmen } from "./ueberweisen.ts";

/* Storno einer gebuchten Reise: Buchungen, Auslagen und Posten gehen zusammen zurück; was ausgezahlt ist, muss vorher aufgehoben sein */

interface Storno {
  id: string;
  grund: string;
}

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
      .select({ documentId: reiseBelege.documentId, ausgelegt: reiseBelege.ausgelegt })
      .from(reiseBelege)
      .where(eq(reiseBelege.reiseId, alt.id));
    if (belege.length > 0) await tx.insert(reiseBelege).values(belege.map((b) => ({ reiseId: id, ...b })));
    return { id };
  });

async function stornierenIn(tx: Tx, actor: string, { id, grund }: Storno, heute: string): Promise<Reisezeile> {
  await sperreReisen(tx);
  const [r] = await tx.select().from(reisen).where(eq(reisen.id, id));
  if (!r?.gebuchtAt || !reiseSichtbar(r.reisender)) throw new ReisenError("Die Reise gibt es nicht.");
  const [schon] = await tx.select({ id: reiseStornos.id }).from(reiseStornos).where(eq(reiseStornos.reiseId, id));
  if (schon) throw new ReisenError("Die Reise ist schon storniert.");
  const [p] = await tx.select({ id: posten.id }).from(posten).where(eq(posten.reiseId, id)).for("update");
  if (p) await auszahlungPruefen(tx, p.id);
  await ueberweisungZuruecknehmen(tx, id);
  await tx.insert(reiseStornos).values({ reiseId: id, grund, createdBy: actor });
  const books = await openBooks(tx);
  const e = schema.journalEntries;
  const buchungen = await tx
    .select({ id: e.id })
    .from(e)
    .where(and(eq(e.sourceType, "reise"), eq(e.sourceId, id), isNull(e.reversesId)))
    .orderBy(asc(e.date));
  for (const buchung of buchungen) await bewegungZurueck(tx, buchung.id, await postReversalOf(tx, books, buchung.id));
  const auslagen = await tx.select({ id: reiseAuslagen.belegzahlungId }).from(reiseAuslagen).where(eq(reiseAuslagen.reiseId, id));
  for (const auslage of auslagen) await storniereBelegzahlungIn(tx, actor, auslage.id, heute);
  return r;
}

async function auszahlungPruefen(tx: Tx, postenId: string): Promise<void> {
  const zahlungen = (await postenBewegungenVon(postenId, tx)).filter((b) => b.quelle === "bank" || b.quelle === "kasse");
  const ausgezahlt = zahlungen.reduce((s, b) => s - b.betrag, 0);
  if (ausgezahlt !== 0) throw new ReisenError(`Davon sind schon ${formatEuro(ausgezahlt)} ausgezahlt. Hebe zuerst die Zahlung in Bank oder Kasse auf.`);
}

/** Die Gegenbuchung bewegt auch den Posten der beschäftigten Person zurück */
async function bewegungZurueck(tx: Tx, journalEntryId: string, gegenbuchung: string): Promise<void> {
  const b = postenBewegungen;
  const [zeile] = await tx.select().from(b).where(eq(b.journalEntryId, journalEntryId));
  if (!zeile) return;
  const { postenId, datum, betrag, id: reversesId } = zeile;
  await postenBewegung(tx, { postenId }, { journalEntryId: gegenbuchung, datum: datum!, betrag: -betrag!, text: "Storno", reversesId });
}
