import { roundHalfAwayFromZero, type Cents } from "../money.ts";

/*
 * Geldwerter Vorteil eines Dienstwagens nach dem Listenpreis (§ 8 Abs. 2 Satz 2, 3 und 5 EStG; BMF v. 3.3.2022, BStBl I S. 232), je
 * Kalendermonat:
 * - Privatfahrten: 1 % des Listenpreises, bei Elektro- und Hybridautos ermäßigt (privateUseMonth),
 * - Wege zur ersten Tätigkeitsstätte: 0,03 % je Kilometer der einfachen Strecke (Rn. 9 und 12) oder, einheitlich fürs ganze Jahr, 0,002 %
 *   je Kilometer und Fahrt für höchstens 180 Fahrten im Jahr (Rn. 13).
 * Ein Nutzungsentgelt mindert den Vorteil, höchstens bis null (Rn. 52).
 */

/**
 * Mindestens so viele Kilometer muss ein Plug-in-Hybrid rein elektrisch schaffen, um mit dem halben Listenpreis zu zählen, je nach Tag der
 * Anschaffung (§ 6 Abs. 1 Nr. 4 Satz 2 Nr. 2, 4 und 5 EStG, für Arbeitnehmer § 8 Abs. 2 Satz 2 EStG); es genügt auch ein CO₂-Ausstoß bis 50 g je km
 */
export const hybridReichweite = (anschaffung: string): number => (anschaffung < "2022-01-01" ? 40 : anschaffung < "2025-01-01" ? 60 : 80);

/** Höchstzahl der Fahrten im Jahr bei der Einzelbewertung (BMF v. 3.3.2022, Rn. 13 Buchst. c) */
export const EINZELBEWERTUNG_FAHRTEN = 180;

export interface DienstwagenMonat {
  /** 1 % des (ermäßigten) Listenpreises im Monat: `withdrawal` aus privateUseMonth */
  einProzent: Cents;
  /** Auch für Privatfahrten überlassen; sonst zählen nur die Wege (Rn. 11) */
  privat: boolean;
  /** Volle Kilometer der einfachen Strecke */
  km: number;
  /** Einzelbewertung: Tage mit einem Weg in diesem Monat und davor im Jahr; null: 0,03 % im Monat */
  fahrten: { imMonat: number; vorher: number } | null;
  nutzungsentgelt: Cents;
}

export interface Dienstwagenvorteil {
  privat: Cents;
  wege: Cents;
  /** Fahrten, die bei der Einzelbewertung zählen; null: 0,03 % im Monat */
  fahrten: number | null;
  nutzungsentgelt: Cents;
  gesamt: Cents;
}

export function dienstwagenvorteil(m: DienstwagenMonat): Dienstwagenvorteil {
  const fahrten = m.fahrten && Math.min(m.fahrten.imMonat, Math.max(0, EINZELBEWERTUNG_FAHRTEN - m.fahrten.vorher));
  const privat = m.privat ? m.einProzent : 0;
  // 0,03 % sind 3 % von 1 %, 0,002 % je Fahrt sind 0,2 % davon
  const wege = roundHalfAwayFromZero((m.einProzent * m.km * (fahrten === null ? 30 : 2 * fahrten)) / 1_000);
  const nutzungsentgelt = Math.min(m.nutzungsentgelt, privat + wege);
  return { privat, wege, fahrten, nutzungsentgelt, gesamt: privat + wege - nutzungsentgelt };
}
