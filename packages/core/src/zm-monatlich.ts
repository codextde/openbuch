import { naechsterWerktag } from "./holidays.ts";
import type { Cents } from "./money.ts";
import { isQuarter, monthIndex, monthsOfPeriod, quarterOfMonth, type VatPeriod } from "./period.ts";
import type { ZmArt } from "./zm.ts";

/*
 * Monatliche Zusammenfassende Meldung (§ 18a Abs. 1 bis 3 UStG, UStAE 18a.2): Pflicht, sobald die innergemeinschaftlichen Lieferungen des
 * laufenden oder eines der vier vorangegangenen Quartale 50.000 € übersteigen. Der Nutzer stellt den Wechsel ein, Haben prüft die Grenze.
 */

/** § 18a Abs. 1 Satz 2 UStG: Bis zu diesem Betrag je Quartal darf vierteljährlich gemeldet werden */
export const ZM_QUARTAL_BIS: Cents = 50_000_00;

/** Ab diesem Monat (1–12) monatlich oder wieder je Quartal; monatlich auch mitten im Quartal, in dem Monat, der die Grenze überschreitet */
export interface ZmWechsel {
  year: number;
  month: number;
  monatlich: boolean;
}

/** Aus allen Einträgen in der Reihenfolge ihres Speicherns die, die gelten: Ein neuer ersetzt, was ab seinem Monat galt */
export function geltendeZmWechsel(eintraege: readonly ZmWechsel[]): ZmWechsel[] {
  const geltend: ZmWechsel[] = [];
  for (const neu of eintraege) {
    while (geltend.length > 0 && monthIndex(geltend.at(-1)!) >= monthIndex(neu)) geltend.pop();
    geltend.push(neu);
  }
  return geltend;
}

const quartalDes = ({ year, month }: VatPeriod): VatPeriod => ({ year, month: month <= 12 ? quarterOfMonth(month) : month });

/**
 * Ab welchem Monat im Quartal die monatliche Meldung gilt; null bei vierteljährlicher. Beginnt sie mitten im Quartal, sind auch dessen
 * frühere Monate einzeln zu melden (UStAE 18a.2 Abs. 2 Satz 2 und 3).
 */
export function zmMonatlichAb(wechsel: readonly ZmWechsel[], period: VatPeriod): VatPeriod | null {
  const [erster, , letzter] = monthsOfPeriod(quartalDes(period)) as [VatPeriod, VatPeriod, VatPeriod];
  const geltend = wechsel.filter((w) => monthIndex(w) <= monthIndex(letzter)).at(-1);
  if (!geltend?.monatlich) return null;
  return monthIndex(geltend) > monthIndex(erster) ? { year: geltend.year, month: geltend.month } : erster;
}

/** 25. Tag nach Ablauf des Monats; für die Monate vor dem Überschreiten der Grenze gilt dessen Frist (§ 18a Abs. 1 Satz 3 UStG) */
export function zmMonatsfrist(wechsel: readonly ZmWechsel[], monat: VatPeriod): string {
  const ab = zmMonatlichAb(wechsel, monat);
  const { year, month } = ab && monthIndex(ab) > monthIndex(monat) ? ab : monat;
  return naechsterWerktag(month === 12 ? `${year + 1}-01-25` : `${year}-${String(month + 1).padStart(2, "0")}-25`, null);
}

/** Sonstige Leistungen stehen bei monatlicher Meldung im letzten Monat des Quartals, für das ganze Quartal (§ 18a Abs. 2 Satz 2 UStG) */
export const zmMeldet = (period: VatPeriod, art: ZmArt): boolean => art !== "S" || period.month > 12 || period.month % 3 === 0;

/** Der Monat, mit dem die Lieferungen des Quartals die Grenze übersteigen; null, solange sie darunter bleiben */
export function zmGrenzmonat(quartal: VatPeriod, lieferungenJeMonat: readonly Cents[]): VatPeriod | null {
  const monate = monthsOfPeriod(quartal);
  const index = lieferungenJeMonat.findIndex((_, i) => lieferungenJeMonat.slice(0, i + 1).reduce((s, b) => s + b, 0) > ZM_QUARTAL_BIS);
  return monate[index] ?? null;
}

/** Die vier Quartale vor dem des Zeitraums, das jüngste zuerst */
export function vierQuartaleDavor(period: VatPeriod): VatPeriod[] {
  const { year, month } = quartalDes(period);
  return [1, 2, 3, 4].map((n) => {
    const index = year * 4 + (month - 41) - n;
    return { year: Math.floor(index / 4), month: 41 + (index % 4) };
  });
}

/** Ist der Zeitraum ein einzelner Monat? */
export const istZmMonat = (period: VatPeriod): boolean => period.month <= 12 && !isQuarter(period);
