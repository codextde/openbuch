import { gemeldeterStand, istZmMonat, isZmJahr, monthsOfPeriod, quarterOfMonth, zmEuro, zmMeldet, type VatPeriod } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { computeVatFigures } from "./vat-figures.ts";
import { quartaleVon } from "./zm-quellen.ts";
import { sentMeldungen } from "./zm.ts";

/*
 * Gesendete Zusammenfassende Meldung gegen Kz 21 und 41 aus dem Journal (#1116, Hinweis von Dudeplayz in #1144): Die ZM
 * rechnet aus den Rechnungen, die Voranmeldung aus dem Journal. Das BZSt gleicht beide ab (§ 18a, § 18b UStG); eine
 * innergemeinschaftliche Lieferung, die in der ZM nicht oder unrichtig steht, ist steuerpflichtig (Anleitung zur
 * Voranmeldung 2026, Zeile 19, mit UStAE 4.1.2 Abs. 2 und 3). Verglichen wird der Stand beim BZSt nach dem Vermerk einer
 * Abgabe außerhalb von Haben und allen echt übermittelten Meldungen des Zeitraums mit Kz 21 bzw. 41 aus dem
 * Journal, bei jährlicher Meldung (§ 18a Abs. 9 UStG) beides für das Kalenderjahr, beides in vollen Euro. Wie in der Vorprüfung der ZM (zmIssues) ist bis zu ein Euro je Zeile und Voranmeldung
 * Rundung.
 */

export interface ZmAbweichung {
  period: VatPeriod;
  art: "S" | "L";
  /** Volle Euro */
  gemeldet: number;
  journal: number;
}

const KENNZAHL = { S: "kz21", L: "kz41" } as const;

/** Quartal (41–44), in dem ein Monat bzw. Quartal der Voranmeldung liegt */
export const quartalVon = (period: VatPeriod): VatPeriod => (period.month > 12 ? period : { year: period.year, month: 40 + Math.ceil(period.month / 3) });

/** Abweichungen der gesendeten oder vermerkten ZM eines Quartals oder Kalenderjahres von Kz 21 und 41 aus dem Journal; leer ohne gemeldeten Stand */
export async function zmAbweichungen(zeitraum: VatPeriod, q: Db | Tx = db): Promise<ZmAbweichung[]> {
  const meldungen = await sentMeldungen(zeitraum, q);
  if (meldungen.length === 0) return [];
  const stand = gemeldeterStand(meldungen);
  const journalwert = { kz21: 0, kz41: 0 };
  for (const teil of quartaleVon(zeitraum)) {
    const figures = await computeVatFigures(teil, q);
    journalwert.kz21 += figures.kz21;
    journalwert.kz41 += figures.kz41;
  }
  // Eine Monatsmeldung enthält die sonstigen Leistungen des ganzen Quartals oder keine (zmMeldet)
  if (istZmMonat(zeitraum)) {
    journalwert.kz21 = zmMeldet(zeitraum, "S") ? (await computeVatFigures({ year: zeitraum.year, month: quarterOfMonth(zeitraum.month) }, q)).kz21 : 0;
  }
  // Für das Jahr wird nur einmal auf volle Euro abgeschnitten, nicht je Voranmeldung
  const voranmeldungen = isZmJahr(zeitraum) ? 1 : monthsOfPeriod(zeitraum).length;
  const result: ZmAbweichung[] = [];
  for (const art of ["S", "L"] as const) {
    const zeilen = stand.filter((z) => z.art === art);
    const gemeldet = zeilen.reduce((s, z) => s + zmEuro(z.betrag), 0);
    const journal = zmEuro(journalwert[KENNZAHL[art]]);
    if (Math.abs(gemeldet - journal) > zeilen.length + voranmeldungen) result.push({ period: zeitraum, art, gemeldet, journal });
  }
  return result;
}

/** Abweichungen eines Quartals, ob es in einer Meldung oder je Monat gemeldet ist */
export async function zmAbweichungenImQuartal(quartal: VatPeriod, q: Db | Tx = db): Promise<ZmAbweichung[]> {
  const result: ZmAbweichung[] = [];
  for (const zeitraum of [quartal, ...(isZmJahr(quartal) ? [] : monthsOfPeriod(quartal))]) result.push(...(await zmAbweichungen(zeitraum, q)));
  return result;
}

/** Wie zmAbweichungen für alle Meldezeiträume eines Jahres mit gesendeter oder vermerkter ZM (zm-vermerk.ts) */
export async function zmAbweichungenImJahr(year: number, q: Db | Tx = db): Promise<ZmAbweichung[]> {
  const z = schema.zmSubmissions;
  const f = schema.zmFilings;
  const [gesendet, vermerkt] = await Promise.all([
    q
      .selectDistinct({ month: z.month })
      .from(z)
      .where(and(eq(z.year, year), eq(z.kind, "send"), eq(z.ok, true))),
    q.select({ month: f.month }).from(f).where(eq(f.year, year)),
  ]);
  const zeitraeume = [...new Set([...gesendet, ...vermerkt].map((r) => r.month))].sort((a, b) => a - b);
  const result: ZmAbweichung[] = [];
  for (const month of zeitraeume) result.push(...(await zmAbweichungen({ year, month }, q)));
  return result;
}

export const ZM_POSTEN: Record<ZmAbweichung["art"], string> = {
  S: "Gesendete ZM, sonstige Leistungen gegen Kz 21",
  L: "Gesendete ZM, innergemeinschaftliche Lieferungen gegen Kz 41",
};
