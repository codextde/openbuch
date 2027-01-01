import { reiseAbrechnen } from "@haben/core";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { reiseBelege, reisen } from "../../db/openbuch/reisen.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { alsReise, type ReiseAngaben, reiseSchema, type ReiseEingabe } from "./eingabe.ts";
import { ReisenError } from "./fehler.ts";
import { gilt, personLaden, reiseSichtbar, schonAbgerechnet } from "./person.ts";

/* Entwürfe: anlegen, ändern, löschen. Gebucht ist nichts, bis buchen.ts die Reise bucht. */

/** Ein Beleg gehört höchstens zu einer gebuchten Reise */
async function belegePruefen(tx: Tx, reiseId: string, belege: ReiseAngaben["belege"]): Promise<void> {
  const ids = belege.map((b) => b.documentId);
  if (ids.length === 0) return;
  const d = schema.documents;
  const da = await tx.select({ id: d.id }).from(d).where(inArray(d.id, ids));
  if (da.length !== ids.length) throw new ReisenError("Einen der Belege gibt es nicht mehr. Lade die Seite neu.");
  const [andere] = await tx
    .select({ nummer: reisen.nummer })
    .from(reiseBelege)
    .innerJoin(reisen, eq(reisen.id, reiseBelege.reiseId))
    .where(and(inArray(reiseBelege.documentId, ids), ne(reisen.id, reiseId), gilt()))
    .limit(1);
  if (andere) throw new ReisenError(`Einer der Belege gehört schon zur Reise ${andere.nummer}.`);
}

/** Dieselbe Fahrt aus dem Fahrtenbuch bringt nur einmal Kilometergeld */
async function fahrtenPruefen(tx: Tx, reiseId: string, fahrten: ReiseAngaben["fahrten"]): Promise<void> {
  const ids = fahrten.flatMap((f) => f.tripId ?? []);
  if (ids.length === 0) return;
  if (new Set(ids).size < ids.length) throw new ReisenError("Eine Fahrt aus dem Fahrtenbuch steht doppelt in der Reise.");
  const [andere] = await tx.execute<{ nummer: string; strecke: string }>(sql`
    select ${reisen.nummer} as nummer, f ->> 'strecke' as strecke
      from ${reisen} cross join lateral jsonb_array_elements(${reisen.angaben} -> 'fahrten') f
     where f ->> 'tripId' in ${ids} and ${reisen.id} <> ${reiseId} and ${gilt()} limit 1`);
  if (andere) throw new ReisenError(`Die Fahrt „${andere.strecke}“ aus dem Fahrtenbuch steht schon in der Reise ${andere.nummer}.`);
}

/** Speichert den Entwurf in der laufenden Transaktion und gibt ihn zurück, wie er in der Datenbank steht */
export async function entwurfSpeichernIn(tx: Tx, actor: string, a: ReiseAngaben): Promise<typeof reisen.$inferSelect> {
  if (!reiseSichtbar(a.reisender)) throw new ReisenError("Dafür fehlt dir das Recht „Lohn“.");
  const [vorhanden] = await tx.select().from(reisen).where(eq(reisen.id, a.id)).for("update");
  if (vorhanden && !reiseSichtbar(vorhanden.reisender)) throw new ReisenError("Die Reise gibt es nicht.");
  if (vorhanden?.gebuchtAt) throw new ReisenError(`Die Reise ${vorhanden.nummer} ist schon gebucht. Storniere sie, um sie zu ändern.`);
  const person = await personLaden(tx, a, await loadCompany(tx));
  await belegePruefen(tx, a.id, a.belege);
  await fahrtenPruefen(tx, a.id, a.fahrten);
  const reise = alsReise(a);
  const abrechnung = reiseAbrechnen(reise, await schonAbgerechnet(tx, { ...person, reisender: a.reisender }, a));
  const { reisender, beginn, ende, ...angaben } = reise;
  const werte = {
    ...{ reisender, beginn, ende, angaben, abrechnung, gesamt: abrechnung.gesamt, ...person },
    ...{ ziel: a.ziel, anlass: a.anlass, notiz: a.notiz, kost1Id: a.kost1Id },
  };
  const [zeile] = vorhanden
    ? await tx
        .update(reisen)
        .set({ ...werte, updatedAt: new Date() })
        .where(eq(reisen.id, a.id))
        .returning()
    : await tx
        .insert(reisen)
        .values({ id: a.id, createdBy: actor, ...werte })
        .returning();
  await tx.delete(reiseBelege).where(eq(reiseBelege.reiseId, a.id));
  // Nur beim Inhaber zählt der Tag, an dem er bezahlt hat; allen anderen erstattet der Betrieb die Auslage nach der Reise
  const bezahltAm = (b: (typeof a.belege)[number]) => (b.ausgelegt && a.reisender === "inhaber" ? b.bezahltAm : null);
  if (a.belege.length > 0) await tx.insert(reiseBelege).values(a.belege.map((b) => ({ reiseId: a.id, ...b, bezahltAm: bezahltAm(b) })));
  return zeile!;
}

export async function entwurfSpeichern(actor: string, eingabe: ReiseEingabe): Promise<{ id: string }> {
  const a = reiseSchema.parse(eingabe);
  await withActor(actor, (tx) => entwurfSpeichernIn(tx, actor, a));
  return { id: a.id };
}

export async function entwurfLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [zeile] = await tx.select({ reisender: reisen.reisender }).from(reisen).where(eq(reisen.id, id)).for("update");
    if (!zeile || !reiseSichtbar(zeile.reisender)) throw new ReisenError("Die Reise gibt es nicht.");
    const weg = await tx
      .delete(reisen)
      .where(and(eq(reisen.id, id), isNull(reisen.gebuchtAt)))
      .returning({ id: reisen.id });
    if (weg.length === 0) throw new ReisenError("Eine gebuchte Reise lässt sich nicht löschen, nur stornieren.");
  });
}
