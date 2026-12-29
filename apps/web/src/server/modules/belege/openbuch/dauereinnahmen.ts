import { dauerbelegPeriode, dauerbelegText, folgeTermin, RECURRENCE_KEYS, terminAbStichtag } from "@haben/core";
import { and, asc, count, eq, lte } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { dauereinnahmen, dauereinnahmeTermine } from "../../../db/openbuch/belege.ts";
import { reportInternalError, userMessage } from "../../../errors.ts";
import { einnahmeErfassen, einnahmeSchema, type UmsatzStand } from "../../rechnungen/index.ts";
import { DocumentError } from "../document-error.ts";

/*
 * Wiederkehrende Einnahmen ohne eigene Rechnung, etwa die Miete eines Mieters mit Vertrag. Jeder Termin wird eine gebuchte
 * Einnahme mit Eigenbeleg (einnahmeErfassen); wer Rechnungen schreiben muss, nimmt die wiederkehrende Rechnung.
 */

const ACTOR = "system:dauereinnahmen";
/** Wie beim Dauerbeleg: Ein falsches Startdatum soll den Lauf nicht endlos beschäftigen */
const HOECHSTENS_TERMINE = 120;

export const dauereinnahmeSchema = z
  .object({
    ...einnahmeSchema.pick({ kontaktId: true, wofuer: true, behandlung: true, vorschrift: true, betraege: true, ownAccountId: true }).shape,
    recurrence: z.enum(RECURRENCE_KEYS, "Dieses Intervall gibt es nicht."),
    nextDate: z.iso.date(),
    endDate: z.iso.date().nullable().default(null),
  })
  .refine((e) => e.endDate === null || e.endDate >= e.nextDate, "Das Ende liegt vor dem ersten Termin.")
  .refine((e) => e.behandlung === "regulaer" || e.betraege.every((b) => b.satz === 0), "Ohne Umsatzsteuer gibt es nur den Satz 0 %.");
export type DauereinnahmeInput = z.input<typeof dauereinnahmeSchema>;
type Dauereinnahme = typeof dauereinnahmen.$inferSelect;

function spalten(raw: DauereinnahmeInput) {
  const { kontaktId, recurrence, nextDate, endDate, ...angaben } = dauereinnahmeSchema.parse(raw);
  return { kontaktId, recurrence, nextDate, endDate, angaben, anchorDay: Number(nextDate.slice(8, 10)), lastError: null, geaendertAt: new Date() };
}

/** Legt eine Dauereinnahme an oder ändert sie; geändert wird nur, was künftige Termine tragen */
export async function dauereinnahmeSpeichern(actor: string, id: string | null, raw: DauereinnahmeInput): Promise<string> {
  const werte = spalten(raw);
  return withActor(actor, async (tx) => {
    if (!id) return (await tx.insert(dauereinnahmen).values(werte).returning({ id: dauereinnahmen.id }))[0]!.id;
    const alt = await sperren(tx, id);
    if (alt.status === "beendet") throw new DocumentError("Die Einnahme ist beendet. Setze sie zuerst fort.");
    // Der Monatsletzte bleibt es auch, wenn der nächste Termin auf den 28. fällt
    const anchorDay = alt.nextDate === werte.nextDate && alt.recurrence === werte.recurrence ? alt.anchorDay : werte.anchorDay;
    await tx
      .update(dauereinnahmen)
      .set({ ...werte, anchorDay })
      .where(eq(dauereinnahmen.id, id));
    return id;
  });
}

async function sperren(tx: Tx, id: string): Promise<Dauereinnahme> {
  const [zeile] = await tx.select().from(dauereinnahmen).where(eq(dauereinnahmen.id, id)).for("update");
  if (!zeile) throw new DocumentError("Diese wiederkehrende Einnahme gibt es nicht mehr.");
  return zeile;
}

export const DAUEREINNAHME_AKTIONEN = ["pausieren", "fortsetzen", "beenden", "loeschen"] as const;

/** Fortsetzen macht beim ersten Termin ab heute weiter; löschen geht nur, solange keine Einnahme daraus entstanden ist */
export async function dauereinnahmeAktion(actor: string, id: string, aktion: (typeof DAUEREINNAHME_AKTIONEN)[number], heute: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const zeile = await sperren(tx, id);
    if (aktion === "loeschen") {
      const [termin] = await tx.select({ id: dauereinnahmeTermine.id }).from(dauereinnahmeTermine).where(eq(dauereinnahmeTermine.dauereinnahmeId, id)).limit(1);
      if (termin) throw new DocumentError("Daraus sind schon Einnahmen entstanden. Beende sie stattdessen.");
      await tx.delete(dauereinnahmen).where(eq(dauereinnahmen.id, id));
      return;
    }
    const nextDate = aktion === "fortsetzen" ? terminAbStichtag(zeile, heute) : zeile.nextDate;
    if (aktion === "fortsetzen" && zeile.endDate !== null && nextDate > zeile.endDate) throw new DocumentError("Das Ende liegt vor dem nächsten Termin.");
    const status = aktion === "fortsetzen" ? "aktiv" : aktion === "pausieren" ? "pausiert" : "beendet";
    await tx.update(dauereinnahmen).set({ status, nextDate, lastError: null, geaendertAt: new Date() }).where(eq(dauereinnahmen.id, id));
  });
}

export async function listDauereinnahmen() {
  const zeilen = await db
    .select({ einnahme: dauereinnahmen, kunde: schema.contacts.name, anzahl: count(dauereinnahmeTermine.id) })
    .from(dauereinnahmen)
    .leftJoin(schema.contacts, eq(schema.contacts.id, dauereinnahmen.kontaktId))
    .leftJoin(dauereinnahmeTermine, eq(dauereinnahmeTermine.dauereinnahmeId, dauereinnahmen.id))
    .groupBy(dauereinnahmen.id, schema.contacts.name)
    .orderBy(asc(dauereinnahmen.nextDate), asc(dauereinnahmen.erstelltAt));
  return zeilen.map(({ einnahme, ...rest }) => ({ ...einnahme, ...rest }));
}

export async function getDauereinnahme(id: string): Promise<Dauereinnahme | null> {
  return (await db.select().from(dauereinnahmen).where(eq(dauereinnahmen.id, id)))[0] ?? null;
}

/**
 * Ein Termin. Buchung, Vermerk der Periode und nächster Termin stehen in einer Transaktion: Bricht der Lauf ab, entsteht der
 * Termin beim nächsten Mal, und zwei gleichzeitige Läufe scheitern am eindeutigen Index statt doppelt zu buchen.
 */
async function termin(e: Dauereinnahme, umsatzStand: UmsatzStand): Promise<Dauereinnahme> {
  const datum = e.nextDate;
  const nextDate = folgeTermin(datum, e);
  const status = e.endDate !== null && nextDate > e.endDate ? "beendet" : "aktiv";
  const periode = dauerbelegPeriode(datum, e.recurrence);
  const weiter = (tx: Tx) => tx.update(dauereinnahmen).set({ nextDate, status, lastError: null }).where(eq(dauereinnahmen.id, e.id));
  const [schon] = await db
    .select({ id: dauereinnahmeTermine.id })
    .from(dauereinnahmeTermine)
    .where(and(eq(dauereinnahmeTermine.dauereinnahmeId, e.id), eq(dauereinnahmeTermine.periode, periode)));
  if (schon) await withActor(ACTOR, weiter);
  else {
    const angaben = { ...e.angaben, wofuer: dauerbelegText(e.angaben.wofuer, datum) };
    await einnahmeErfassen(
      ACTOR,
      "OpenBuch, wiederkehrende Einnahme",
      { ...angaben, art: "einnahme", datum, kontaktId: e.kontaktId },
      null,
      umsatzStand,
      async (tx, invoiceId) => {
        const jetzt = await sperren(tx, e.id);
        if (jetzt.status !== "aktiv" || jetzt.nextDate !== datum) throw new DocumentError("Der Termin ist gerade anders bearbeitet worden.");
        await tx.insert(dauereinnahmeTermine).values({ dauereinnahmeId: e.id, periode, invoiceId });
        await weiter(tx);
      },
    );
  }
  return { ...e, nextDate, status };
}

/** Bucht alle fälligen Termine; ein Fehler hält nur seine Einnahme an und steht an ihr */
export async function runDueDauereinnahmen(heute: string, umsatzStand: UmsatzStand): Promise<{ created: number; errors: string[] }> {
  const faellig = await db
    .select()
    .from(dauereinnahmen)
    .where(and(eq(dauereinnahmen.status, "aktiv"), lte(dauereinnahmen.nextDate, heute)))
    .orderBy(asc(dauereinnahmen.nextDate));
  const errors: string[] = [];
  // let: Zähler über alle Vorlagen und Termine
  let created = 0;
  for (const vorlage of faellig) {
    // let: Der Stand rückt mit jedem Termin weiter
    let e = vorlage;
    try {
      for (const _ of Array.from({ length: HOECHSTENS_TERMINE })) {
        if (e.status !== "aktiv" || e.nextDate > heute) break;
        e = await termin(e, umsatzStand);
        created++;
      }
    } catch (error) {
      const lastError = userMessage(error) ?? reportInternalError("Wiederkehrende Einnahme", error);
      // Hat ein gleichzeitiger Lauf den Termin schon gebucht, ist er weitergerückt und nichts zu melden
      const offen = and(eq(dauereinnahmen.id, e.id), eq(dauereinnahmen.nextDate, e.nextDate), eq(dauereinnahmen.status, "aktiv"));
      const vermerkt = await withActor(ACTOR, (tx) => tx.update(dauereinnahmen).set({ lastError }).where(offen).returning({ id: dauereinnahmen.id }));
      if (vermerkt.length > 0) errors.push(`${vorlage.angaben.wofuer}: ${lastError}`);
    }
  }
  return { created, errors };
}
