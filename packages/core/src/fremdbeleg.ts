import { foreignToEuro, parseExchangeRate } from "./currency.ts";
import type { Cents } from "./money.ts";

/*
 * Abbuchungen zu einem Beleg in Fremdwährung: Die Bank rechnet zu ihrem eigenen Kurs um, deshalb passt der Betrag in Euro
 * nur ungefähr zum Umsatzsteuer-Umrechnungskurs des Monats (§ 16 Abs. 6 UStG).
 */

const TAGE = 10;
const ABWEICHUNG_PROZENT = 3;

export interface FremdBeleg {
  /** Zahlbetrag in der Fremdwährung, positiv bei einer Ausgabe */
  original: Cents;
  /** 1 EUR = kurs Fremdwährung */
  kurs: string;
  datum: string;
}

export interface FremdTreffer<T> {
  umsatz: T;
  /** Kurs, zu dem die Bank umgerechnet hat, aus beiden Beträgen */
  bankkurs: string;
  /** Tage nach dem Belegdatum, davor negativ */
  tage: number;
}

const tageZwischen = (von: string, bis: string) => Math.round((Date.parse(`${bis}T00:00:00Z`) - Date.parse(`${von}T00:00:00Z`)) / 86_400_000);

/** Kurs aus Betrag in Fremdwährung und in Euro, mit sechs Nachkommastellen und kaufmännisch gerundet; null ohne Betrag */
export function kursAusBetraegen(original: Cents, euro: Cents): string | null {
  if (original === 0 || euro === 0) return null;
  const [o, e] = [BigInt(Math.abs(original)), BigInt(Math.abs(euro))];
  const einheiten = (2n * o * 1_000_000n + e) / (2n * e);
  const ganz = einheiten / 1_000_000n;
  return parseExchangeRate(`${ganz}.${String(einheiten % 1_000_000n).padStart(6, "0")}`);
}

/** Umsätze binnen zehn Tagen, deren Betrag höchstens drei Prozent vom Beleg in Euro abweicht; der am besten passende zuerst */
export function umsaetzeZumFremdbeleg<T extends { amount: Cents; bookingDate: string }>(beleg: FremdBeleg, umsaetze: readonly T[]): FremdTreffer<T>[] {
  const erwartet = -foreignToEuro(beleg.original, beleg.kurs);
  if (erwartet === 0) return [];
  return umsaetze
    .flatMap((umsatz) => {
      const tage = tageZwischen(beleg.datum, umsatz.bookingDate);
      const abweichung = Math.abs(umsatz.amount - erwartet);
      if (Math.sign(umsatz.amount) !== Math.sign(erwartet) || Math.abs(tage) > TAGE || abweichung * 100 > Math.abs(erwartet) * ABWEICHUNG_PROZENT) return [];
      const bankkurs = kursAusBetraegen(beleg.original, umsatz.amount);
      return bankkurs ? [{ treffer: { umsatz, bankkurs, tage }, abweichung }] : [];
    })
    .sort((a, b) => a.abweichung - b.abweichung || Math.abs(a.treffer.tage) - Math.abs(b.treffer.tage))
    .map(({ treffer }) => treffer);
}
