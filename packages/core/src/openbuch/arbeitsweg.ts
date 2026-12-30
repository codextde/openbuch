import type { Kontenrahmen } from "../kontenplan.ts";
import { roundHalfAwayFromZero, type Cents } from "../money.ts";
import { entfernungspauschale } from "../pauschalen.ts";
import { ACCOUNTS, type PostingLine } from "../posting.ts";
import { PRIVATE_USE_ACCOUNTS } from "../private-use.ts";
import { monatsendeVon } from "../steuer13b-teilleistungen.ts";
import { openbuchKonto } from "./konten.ts";

/*
 * Wege des Inhabers zwischen Wohnung und Betriebsstätte mit einem betrieblichen Fahrzeug (§ 4 Abs. 5 Satz 1 Nr. 6 EStG). Die Kosten der
 * Wege stecken schon in den Kfz-Kosten; abziehbar ist davon nur die Entfernungspauschale.
 *
 * Kosten der Wege (Anlage EÜR 2025, Zeile 72 „pauschaliert oder tatsächlich“, abzuziehen):
 * - 1-%-Regel: 0,03 % des Listenpreises je Kilometer und Kalendermonat (§ 4 Abs. 5 Satz 1 Nr. 6 Satz 3 Halbsatz 1 EStG), mit den
 *   Ermäßigungen für Elektro- und Hybridautos nach § 6 Abs. 1 Nr. 4 Satz 2 EStG. Der Monatswert gilt auch bei wenigen Fahrten, nur ein
 *   ganzer Monat ohne Weg zählt nicht (BMF v. 18.11.2009, BStBl I S. 1326, Rn. 14 und 15). Die Einzelbewertung mit 0,002 % je Fahrt
 *   steht nur Arbeitnehmern zu (BFH v. 12.6.2018, VIII R 14/15).
 * - Fahrtenbuch oder höchstens 50 % betriebliche Nutzung: der Anteil der Kilometer an den Gesamtkosten (Halbsatz 2).
 *
 * Abziehbar (Zeile 73): die Entfernungspauschale des Jahres (pauschalen.ts), höchstens die Kosten der Wege. Ist sie höher, entsteht keine
 * zusätzliche Ausgabe (BFH v. 12.6.2002, XI R 55/01).
 */

export interface ArbeitswegMonat {
  /** 1 bis 12 */
  monat: number;
  /** Volle Kilometer der einfachen Strecke */
  km: number;
  /** Tage, an denen der Weg gefahren wurde */
  tage: number;
}

export type ArbeitswegMethode =
  | {
      art: "listenpreis";
      /** Entnahme eines Monats nach der 1-%-Regel (privateUseMonth), schon ermäßigt */
      entnahmeJeMonat: Cents;
      /** Entnahme des ganzen Jahres, für die Kostendeckelung */
      entnahmeImJahr: Cents;
      /** Nachgewiesene Gesamtkosten; null: ohne Kostendeckelung */
      gesamtkosten: Cents | null;
    }
  | { art: "kosten"; gesamtkosten: Cents; kmWege: number; kmGesamt: number };

export interface ArbeitswegErgebnis {
  /** Kosten der Wege, höchstens die Gesamtkosten */
  kosten: Cents;
  /** Entfernungspauschale des Jahres */
  pauschale: Cents;
  abziehbar: Cents;
  nichtAbziehbar: Cents;
  /** Um so viel sinkt die Entnahme nach der 1-%-Regel, damit sie mit den Wegen nicht über den Gesamtkosten liegt */
  entnahmeMinderung: Cents;
}

/** Was an einem Monat nicht stimmt, je Feld; für Formular und Server gleich */
export function arbeitswegFehler(jahr: number, { monat, km, tage }: ArbeitswegMonat): { km?: string; tage?: string } {
  const tageImMonat = Number(monatsendeVon(`${jahr}-${String(monat).padStart(2, "0")}-01`).slice(8));
  return {
    ...(km > 1000 ? { km: "Höchstens 1.000 Kilometer." } : tage > 0 && km <= 0 ? { km: "Zu den Tagen fehlt die Strecke." } : {}),
    ...(tage > tageImMonat ? { tage: `Der Monat hat nur ${tageImMonat} Tage.` } : {}),
  };
}

const summe = (betraege: readonly Cents[]): Cents => betraege.reduce((s, b) => s + b, 0);

/** Monate mit wenigstens einem Weg */
export const monateMitWeg = (monate: readonly ArbeitswegMonat[]): ArbeitswegMonat[] => monate.filter((m) => m.tage > 0 && m.km > 0);

/** 0,03 % des Listenpreises je Kilometer und Monat, also 3 % der Entnahme von 1 % */
export const wegeNachListenpreis = (entnahmeJeMonat: Cents, monate: readonly ArbeitswegMonat[]): Cents =>
  summe(monateMitWeg(monate).map((m) => roundHalfAwayFromZero((entnahmeJeMonat * m.km * 3) / 100)));

export function arbeitsweg(jahr: number, monate: readonly ArbeitswegMonat[], methode: ArbeitswegMethode): ArbeitswegErgebnis {
  const pauschale = summe(monate.map((m) => entfernungspauschale(jahr, m.tage, m.km)));
  const { kosten, entnahmeMinderung } = kostenDerWege(monate, methode);
  const abziehbar = Math.min(pauschale, kosten);
  return { kosten, pauschale, abziehbar, nichtAbziehbar: kosten - abziehbar, entnahmeMinderung };
}

/**
 * Kostendeckelung (BMF v. 18.11.2009, Rn. 18 und 20): Entnahme und Kosten der Wege zusammen höchstens die Gesamtkosten. Wie in der
 * Anleitung zur Anlage EÜR 2025 bleiben die Wege stehen (Zeile 72), und die Entnahme sinkt auf den Rest (Zeile 20).
 */
function kostenDerWege(monate: readonly ArbeitswegMonat[], m: ArbeitswegMethode): Pick<ArbeitswegErgebnis, "kosten" | "entnahmeMinderung"> {
  if (m.art === "kosten") {
    const kosten = m.kmGesamt > 0 ? roundHalfAwayFromZero((m.gesamtkosten * Math.min(m.kmWege, m.kmGesamt)) / m.kmGesamt) : 0;
    return { kosten, entnahmeMinderung: 0 };
  }
  const pauschal = wegeNachListenpreis(m.entnahmeJeMonat, monate);
  if (m.gesamtkosten === null) return { kosten: pauschal, entnahmeMinderung: 0 };
  const kosten = Math.min(pauschal, m.gesamtkosten);
  return { kosten, entnahmeMinderung: Math.min(m.entnahmeImJahr, Math.max(0, m.entnahmeImJahr + kosten - m.gesamtkosten)) };
}

/** Hin- und Rückweg an jedem Tag: Vorschlag für die Kilometer der Wege, wenn kein Fahrtenbuch sie zählt */
export const wegeKilometer = (monate: readonly ArbeitswegMonat[]): number => summe(monate.map((m) => 2 * m.km * m.tage));

/**
 * Buchung ohne Wirkung auf das Ergebnis der Handelsbilanz: Der DATEV-Kontenrahmen trennt den abziehbaren und den nicht abziehbaren Anteil und
 * nimmt die Kosten der Wege im Haben aus den Kfz-Kosten heraus. Die Umsatzsteuer berühren die Wege nicht (UStAE 15.23 Abs. 2 Satz 2).
 */
export function arbeitswegBuchung(e: ArbeitswegErgebnis, kontenrahmen: Kontenrahmen): PostingLine[] {
  const zeile = (account: string, soll: Cents): PostingLine => ({ account, debit: Math.max(soll, 0), credit: Math.max(-soll, 0), taxCode: null });
  return [
    zeile(openbuchKonto("wegeAbziehbar", kontenrahmen), e.abziehbar),
    zeile(openbuchKonto("wegeNichtAbziehbar", kontenrahmen), e.nichtAbziehbar),
    zeile(openbuchKonto("wegeKuerzung", kontenrahmen), -e.kosten),
    zeile(PRIVATE_USE_ACCOUNTS[kontenrahmen].ohneUst, e.entnahmeMinderung),
    zeile(ACCOUNTS[kontenrahmen].privatentnahmen, -e.entnahmeMinderung),
  ].filter((z) => z.debit !== 0 || z.credit !== 0);
}
