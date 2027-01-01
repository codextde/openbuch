import { type Cents, formatEuro } from "@haben/core";
import { type CamtSaldo, parseCamt053 } from "../camt.ts";
import type { Tx } from "../common.ts";
import type { ParsedStatement } from "../types.ts";

/*
 * CAMT.052, der Bericht über den laufenden Tag, als Datei (etwa aus Holvi). Umsätze liest derselbe Leser wie in CAMT.053: Nennt der
 * Auszug vom Abend denselben Umsatz, erkennt ihn die Dublettenprüfung. Anders sind die Salden und dass eine Datei mehrere Stände
 * desselben Tages enthalten kann. Quelle: DFÜ-Abkommen der DK, Anlage 3 V26.11, Kap. 7.
 */

export const isCamt052 = (xml: string): boolean => /<(\w+:)?BkToCstmrAcctRpt[\s>/]/.test(xml);

/**
 * Gebuchte Salden, der bessere zuerst, wie beim Abruf über FinTS (fints/camt-berichte.ts): Schlusssaldo, sonst der gebuchte Zwischenstand.
 * CLAV, ITAV und FWAV nennen den verfügbaren Betrag, je nach Bank mit Kreditlinie, und sind kein Kontostand.
 */
const ENDSALDEN = ["CLBD", "ITBD"];
const ANFANGSSALDEN = ["OPBD", "PRCD"];

/** Salden in der Reihenfolge der Codes; derselbe Code kann zweimal kommen, als Stand vor und nach den Umsätzen */
const saldenNach = (salden: readonly CamtSaldo[], codes: readonly string[]): Cents[][] =>
  codes.map((code) => salden.filter((s) => s.code === code).map((s) => s.betrag)).filter((betraege) => betraege.length > 0);

/** Mehrere Berichte einer Datei wiederholen, was seit dem Morgen gebucht ist: Jeder nennt einen Umsatz so oft, wie es ihn bis dahin gab */
function nurNeue() {
  const bisher = new Map<string, number>();
  const kennung = (t: Tx) => [t.bookingDate, t.amount, t.bankReference, t.endToEndId, t.counterpartyIban, t.purpose].join("|");
  return (txs: Tx[]): Tx[] => {
    const hier = new Map<string, number>();
    const neue = txs.filter((t) => {
      const k = kennung(t);
      const nummer = (hier.get(k) ?? 0) + 1;
      hier.set(k, nummer);
      return nummer > (bisher.get(k) ?? 0);
    });
    for (const [k, anzahl] of hier) bisher.set(k, Math.max(anzahl, bisher.get(k) ?? 0));
    return neue;
  };
}

function abschliessen(result: ParsedStatement, berichte: CamtSaldo[][]): void {
  const letzter = berichte.at(-1) ?? [];
  const ende = saldenNach(letzter, ENDSALDEN)[0]?.at(-1);
  const anfang = saldenNach(berichte[0] ?? [], ANFANGSSALDEN)[0]?.[0];
  // Nennt der jüngste Bericht keinen gebuchten Saldo, ist auch der eines früheren kein Kontostand mehr
  delete result.openingBalance;
  delete result.closingBalance;
  const summe = result.transactions.reduce((s, t) => s + t.amount, 0);
  if (ende !== undefined) result.closingBalance = ende;
  // Nennt der Bericht nur die Umsätze seit dem vorigen, gehört sein Anfangssaldo zu Umsätzen, die hier fehlen
  const passt = ende === undefined || anfang === undefined || anfang + summe === ende;
  if (anfang !== undefined && passt) result.openingBalance = anfang;
  if (!passt)
    result.warnings.push(
      `Anfangssaldo und Umsätze ergeben nicht den gebuchten Saldo von ${formatEuro(ende!)}. Vermutlich enthält der Bericht nicht alle Umsätze des Tages; der Auszug CAMT.053 ergänzt sie.`,
    );
  else if (ende === undefined)
    result.warnings.push("Der Bericht nennt keinen gebuchten Saldo. OpenBuch übernimmt die Umsätze, der Kontostand bleibt der bisherige.");
  else if (!letzter.some((s) => s.code === "CLBD"))
    result.warnings.push("Der Bericht ist ein Zwischenstand: Was die Bank am selben Tag später bucht, steht erst in der nächsten Datei.");
}

/** ISO 20022 camt.052 (Versionen .001.02 bis .001.08). Nur ein Konto pro Datei. */
export const parseCamt052 = (xml: string): ParsedStatement => parseCamt053(xml, { nurNeue: nurNeue(), abschliessen });
