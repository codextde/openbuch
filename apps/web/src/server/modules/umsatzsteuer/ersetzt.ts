import { periodLabel, periodMatchesFrequency, type VatFrequencySetting, type VatPeriod } from "@haben/core";
import { and, eq, gte, not, sql } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { nichtErsetzt, ustErsetzt } from "../../db/openbuch/umsatzsteuer.ts";

/*
 * Für den falschen Zeitraum gesendete Voranmeldungen, etwa ein Quartal statt drei Monaten. Sie bleiben unverändert
 * gespeichert (GoBD) und beim Finanzamt; ändert jemand den Voranmeldungszeitraum und bestätigt das, zählen sie in OpenBuch
 * aber nicht mehr: nicht als abgegeben, nicht im Vorauszahlungssoll und nicht als offener Posten. Wechselt er zurück,
 * gelten sie wieder.
 */

type Kleinunternehmer = (monat: VatPeriod) => boolean;

/** Gesendete Voranmeldungen ab einem Jahr, die nach `settings` keinen Zeitraum mehr haben und noch zählen */
export async function ohneZeitraum(q: Db | Tx, settings: readonly VatFrequencySetting[], abJahr: number, kleinunternehmerAm: Kleinunternehmer) {
  const r = schema.vatReturns;
  const rows = await q
    .select({ id: r.id, year: r.year, month: r.month })
    .from(r)
    .where(and(eq(r.status, "sent"), gte(r.year, abJahr), nichtErsetzt()))
    .orderBy(r.year, r.month);
  return rows.filter((row) => !periodMatchesFrequency(settings, row, kleinunternehmerAm));
}

export const zeitraeumeText = (perioden: readonly VatPeriod[]): string => [...new Set(perioden.map((p) => periodLabel(p)))].join(", ");

/** Hält fest, welche Anmeldungen nicht mehr zählen, und lässt frühere wieder gelten, die zur Einstellung passen */
export async function ersetztNachziehen(
  tx: Tx,
  {
    ersetzen,
    settings,
    abJahr,
    kleinunternehmerAm,
  }: { ersetzen: readonly { id: string }[]; settings: readonly VatFrequencySetting[]; abJahr: number; kleinunternehmerAm: Kleinunternehmer },
): Promise<void> {
  const r = schema.vatReturns;
  const ersetzte = await tx
    .select({ id: r.id, year: r.year, month: r.month })
    .from(r)
    .where(and(eq(r.status, "sent"), gte(r.year, abJahr), not(nichtErsetzt())));
  const wieder = ersetzte.filter((row) => periodMatchesFrequency(settings, row, kleinunternehmerAm));
  const zeilen = [...ersetzen.map((z) => ({ vatReturnId: z.id, ersetzt: true })), ...wieder.map((z) => ({ vatReturnId: z.id, ersetzt: false }))];
  // Wer das Speichern ausgelöst hat, weiß die Transaktion (withActor)
  if (zeilen.length > 0) await tx.insert(ustErsetzt).values(zeilen.map((z) => ({ ...z, createdBy: sql<string>`current_setting('haben.actor')` })));
}

/** Zeitraum je ersetzter Voranmeldung */
export async function ersetzteZeitraeume(q: Db | Tx = db): Promise<Map<string, VatPeriod>> {
  const r = schema.vatReturns;
  const rows = await q
    .select({ id: r.id, year: r.year, month: r.month })
    .from(r)
    .where(and(eq(r.status, "sent"), not(nichtErsetzt())));
  return new Map(rows.map(({ id, ...period }) => [id, period]));
}
