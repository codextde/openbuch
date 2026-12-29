import { addDays, naechsterWerktag } from "./holidays.ts";
import { roundHalfAwayFromZero, type BasisPoints, type Cents } from "./money.ts";
import { parsePercent, skontoPaymentTerms, type SkontoTerm, type SkontoZahlfrist } from "./skonto.ts";
import type { Bundesland } from "./steuernummer.ts";

/* Skonto auf Eingangsrechnungen: aus dem Text des Belegs gelesen oder an der Abbuchung erkannt */

/** Übliche Sätze; nur um genau einen davon gekürzt gilt eine Zahlung ohne Bedingungen am Beleg als Zahlung mit Skonto */
export const UEBLICHE_SKONTOSAETZE: readonly BasisPoints[] = [100, 150, 200, 250, 300, 400, 500];

/** Der übliche Satz, um den `bezahlt` auf den Cent unter `offen` liegt; beide Beträge positiv */
export function vermutetesSkonto(bezahlt: Cents, offen: Cents): { percent: BasisPoints; amount: Cents } | null {
  const amount = offen - bezahlt;
  if (bezahlt <= 0 || amount <= 0) return null;
  const percent = UEBLICHE_SKONTOSAETZE.find((satz) => roundHalfAwayFromZero((offen * satz) / 10_000) === amount);
  return percent === undefined ? null : { percent, amount };
}

export interface GelesenesSkonto {
  percent: BasisPoints;
  days: number;
}

const PROZENT = /(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:%|v\.\s?h\.|prozent)/gi;
const TAGE = /(\d{1,3})\s*(?:kalender)?tage?n?\b/gi;
/** So weit um „Skonto“ gehören Satz und Frist noch zu ihm */
const UMFELD = 90;

const abstand = (stelle: number, wort: number) => Math.abs(stelle - wort);

function naechste(text: string, muster: RegExp, wort: number, passt: (treffer: RegExpExecArray) => boolean): string | undefined {
  return [...text.matchAll(muster)].filter(passt).sort((a, b) => abstand(a.index, wort) - abstand(b.index, wort))[0]?.[1];
}

/**
 * Skonto aus dem Text eines Belegs, etwa „2 % Skonto innerhalb von 10 Tagen, 30 Tage netto“. Nur ein Vorschlag für das
 * Formular: genau ein Satz und eine Frist um das Wort „Skonto“, sonst null. Mehrere Stufen liest es nicht.
 */
export function skontoAusText(text: string): GelesenesSkonto | null {
  const zeile = text.replace(/\s+/g, " ");
  const gelesen = new Map<string, GelesenesSkonto>();
  for (const { index } of zeile.matchAll(/skonto/gi)) {
    const von = Math.max(0, index - UMFELD);
    const umfeld = zeile.slice(von, index + UMFELD);
    const wort = index - von;
    const prozent = naechste(umfeld, PROZENT, wort, () => true);
    // „30 Tage netto“ ist das Zahlungsziel, nicht die Frist für Skonto
    const tage = naechste(umfeld, TAGE, wort, (t) => !/^\s*(?:rein\s+)?netto|^\s*ohne\s+abzug/i.test(umfeld.slice(t.index + t[0].length)));
    const percent = prozent ? parsePercent(prozent) : null;
    if (!percent || percent >= 5000 || !tage) continue;
    const days = Number(tage);
    if (days >= 1 && days <= 120) gelesen.set(`${percent}|${days}`, { percent, days });
  }
  return gelesen.size === 1 ? [...gelesen.values()][0]! : null;
}

/** Eine Stufe in der Form der E-Rechnung (BR-DE-18), auch mit Grundwert; parseSkontoTerms liest sie zurück */
export function skontoZeile({ days, percent, base }: SkontoTerm): string {
  const zeile = skontoPaymentTerms([{ days, percent }]).trim();
  return base === undefined ? zeile : `${zeile}BASISBETRAG=${Math.floor(base / 100)}.${String(base % 100).padStart(2, "0")}#`;
}

/**
 * Fristen einer Eingangsrechnung ab dem Belegdatum, der Abzug auf den Grundwert oder den ganzen Betrag. Endet die Frist an
 * einem Wochenende oder Feiertag, wahrt sie auch eine Zahlung am nächsten Werktag (§ 193 BGB).
 */
export function lieferantenSkonto(stufen: readonly SkontoTerm[], belegdatum: string, gross: Cents, bundesland: Bundesland | null): SkontoZahlfrist[] {
  return stufen.flatMap(({ days, percent, base }) => {
    const amount = roundHalfAwayFromZero(((base ?? gross) * percent) / 10_000);
    if (amount <= 0 || amount >= gross) return [];
    const until = addDays(belegdatum, days);
    return [{ days, percent, until, amount, payable: gross - amount, paidBy: naechsterWerktag(until, bundesland) }];
  });
}
