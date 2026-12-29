import { type Cents, istZmMonat, isZmJahr, monthsOfPeriod, quarterOfMonth, type VatPeriod, zmMeldet } from "@haben/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { nichtErsetzt } from "../../db/openbuch/umsatzsteuer.ts";
import { kennzahlenDerErklaerung } from "./zm-jahr.ts";

/* Kennzahlen der gesendeten Voranmeldungen, mit denen sich die Zusammenfassende Meldung abgleicht */

/**
 * Kz 21 (sonstige Leistungen) bzw. Kz 41 (Lieferungen) der zuletzt gesendeten Voranmeldungen, die im Quartal liegen (die drei
 * Monate oder das Quartal selbst); null, solange nicht für das ganze Quartal gesendet ist.
 */
async function kennzahlGesendet(period: VatPeriod, kz: "kz21" | "kz41", q: Db | Tx): Promise<Cents | null> {
  const months = monthsOfPeriod(period).map((m) => m.month);
  const rows = await q
    .select({ month: schema.vatReturns.month, value: schema.vatReturns[kz] })
    .from(schema.vatReturns)
    .where(
      and(
        eq(schema.vatReturns.year, period.year),
        eq(schema.vatReturns.status, "sent"),
        inArray(schema.vatReturns.month, [...months, period.month]),
        nichtErsetzt(),
      ),
    )
    .orderBy(desc(schema.vatReturns.sentAt));
  const latest = new Map<number, Cents>();
  for (const row of rows) if (!latest.has(row.month)) latest.set(row.month, row.value);
  if (latest.has(period.month)) return latest.get(period.month)!;
  return months.every((m) => latest.has(m)) ? months.reduce((s, m) => s + latest.get(m)!, 0) : null;
}

/**
 * Kz 21 bzw. Kz 41 zum Vergleich: für das Kalenderjahr aus der Erklärung, für einen Monat Kz 41 dieses Monats und die sonstigen Leistungen
 * des Quartals im letzten Monat (zmMeldet)
 */
export async function kennzahlZumVergleich(period: VatPeriod, kz: "kz21" | "kz41", q: Db | Tx): Promise<Cents | null> {
  if (isZmJahr(period)) return (await kennzahlenDerErklaerung(period.year, q))?.[kz] ?? null;
  if (kz === "kz41" || !istZmMonat(period)) return kennzahlGesendet(period, kz, q);
  return zmMeldet(period, "S") ? kennzahlGesendet({ year: period.year, month: quarterOfMonth(period.month) }, kz, q) : null;
}
