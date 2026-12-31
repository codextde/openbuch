import { lohnkirchensteuer } from "../lohnsteuer/index.ts";
import type { BasisPoints, Cents } from "../money.ts";
import type { Bundesland } from "../steuernummer.ts";
import type { Bestandteil, LohnStammdaten } from "./typen.ts";

/*
 * Pauschale Lohnsteuer des Betriebs mit Solidaritätszuschlag (5,5 %, § 1 Abs. 1 SolZG) und Kirchensteuer. Für die Kirchensteuer gibt es
 * zwei Verfahren (gleichlautende Erlasse der Länder vom 8.8.2016, BStBl I S. 773): nur für Mitglieder zum vollen Satz mit
 * Nachweis der übrigen, oder vereinfacht für alle zum ermäßigten Satz des Landes. Die Wahl gilt je Anmeldungszeitraum und
 * Pauschalierungsvorschrift; OpenBuch führt sie für den ganzen Betrieb.
 */

/** Ermäßigter Satz im vereinfachten Verfahren, Stand 2026 und 2027 (Kirchensteuerbeschlüsse und Bekanntmachungen der Länder; Übersicht https://lohn-info.de/kirchensteuer.html) */
const KIRCHE_VEREINFACHT: Record<Bundesland, BasisPoints> = {
  BW: 450,
  BY: 700,
  BE: 500,
  BB: 500,
  HB: 700,
  HH: 400,
  HE: 700,
  MV: 500,
  NI: 600,
  NW: 700,
  RP: 700,
  SL: 700,
  SN: 500,
  ST: 500,
  SH: 600,
  TH: 500,
};

/** Pauschale Steuern auf einen Betrag; Bruchteile eines Cents entfallen */
export function pauschaleSteuer(
  betrag: Cents,
  satz: BasisPoints,
  s: Pick<LohnStammdaten, "konfession">,
  land: Bundesland,
  vereinfacht: boolean,
): NonNullable<Bestandteil["pauschal"]> {
  const lohnsteuer = Math.floor((betrag * satz) / 10_000);
  const kirchensteuer = vereinfacht ? Math.floor((lohnsteuer * KIRCHE_VEREINFACHT[land]) / 10_000) : s.konfession ? lohnkirchensteuer(lohnsteuer, land) : 0;
  return { satz, lohnsteuer, soli: Math.floor((lohnsteuer * 55) / 1000), kirchensteuer, ...(vereinfacht ? { vereinfacht: true } : {}) };
}

/** Der ganze Lohn ist pauschal besteuert: Minijob mit 2 %, kurzfristig mit 25 % oder zusammengerechnet mit 20 % */
export const pauschalBesteuert = (s: Pick<LohnStammdaten, "art" | "minijob" | "pauschal">): boolean =>
  s.pauschal !== undefined || (s.art === "minijob" && s.minijob.pauschsteuer);
