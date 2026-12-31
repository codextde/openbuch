import type { Lohnposten } from "../lohnarten.ts";
import type { Cents } from "../money.ts";
import { tageVon } from "../abwesenheit/tage.ts";
import { monatsgrenzen } from "./kalender.ts";
import { pauschalBesteuert } from "./pauschal.ts";
import type { Bestandteil, LohnStammdaten, Steuern } from "./typen.ts";

/*
 * Beschäftigte mit Bezug zum Ausland beim Lohnsteuerabzug (docs/lohn-ausland.md):
 * - Freistellung nach einem Doppelbesteuerungsabkommen (DBA) oder dem Auslandstätigkeitserlass (ATE): keine Lohnsteuer, solange die
 *   Bescheinigung des Betriebsstättenfinanzamts gilt (§ 39 Abs. 4 Nr. 5 EStG, R 39b.10 LStR). Der Lohn steht in Zeile 16a oder 16b der
 *   Lohnsteuerbescheinigung statt in Zeile 3.
 * - Grenzgänger aus der Schweiz: höchstens 4,5 % des steuerpflichtigen Lohns, laufend und einmalig, wenn die
 *   Ansässigkeitsbescheinigung Gre-1 oder Gre-2 vorliegt (Art. 15a Abs. 1 DBA Schweiz, Art. 3 des Zustimmungsgesetzes vom
 *   30.9.1993, Einführungsschreiben vom 19.9.1994, BStBl I S. 683, Rz 20 bis 27). Ist die Lohnsteuer nach den Merkmalen niedriger,
 *   bleibt es bei ihr (Rz 27).
 * - Wohnsitz in Belgien: Deutschland besteuert den Lohn, mindert die Lohnsteuer aber um 8 %, weil die belgische Gemeinde ihre Steuer
 *   darauf erhebt (Art. 2 des Zusatzabkommens vom 5.11.2002, BGBl. 2003 II S. 1615; Schlussprotokoll zum DBA Belgien Nr. 11 Abs. 2;
 *   OFD Koblenz vom 22.12.2003, S 1301 A). Der Solidaritätszuschlag folgt aus der geminderten Lohnsteuer. Das gilt für Arbeitslohn
 *   nach Art. 15 und 19, nicht für Geschäftsführer nach Art. 16.
 */

export const AUSLAND_ARTEN = {
  wohnsitz: "Wohnt im Ausland, Lohnsteuer wie im Inland",
  schweiz: "Grenzgänger aus der Schweiz, höchstens 4,5 % Lohnsteuer",
  belgien: "Wohnt in Belgien, 8 % weniger Lohnsteuer",
  dba: "Von der Lohnsteuer freigestellt: Doppelbesteuerungsabkommen",
  ate: "Von der Lohnsteuer freigestellt: Auslandstätigkeitserlass",
} as const;
export type AuslandArt = keyof typeof AUSLAND_ARTEN;

/** Großbuchstaben FR mit dem Land, in dem französische Grenzgänger zuletzt gearbeitet haben (Zeile 2 der Bescheinigung) */
export const FR_LAENDER = { BW: "FR1", RP: "FR2", SL: "FR3" } as const;

export interface LohnAusland {
  art: AuslandArt;
  /** Wohnsitzstaat, ISO 3166-1 mit zwei Buchstaben */
  staat: string;
  grenzgaenger?: true;
  fr?: (typeof FR_LAENDER)[keyof typeof FR_LAENDER];
  /** Warum sich der Monat so nicht rechnen lässt, etwa eine Bescheinigung nur für einen Teil des Monats */
  nichtRechenbar?: string;
}

/** Höchstsatz der Abzugsteuer in Promille */
const SCHWEIZ_PROMILLE = 45;
/** Was von der Lohnsteuer bei Wohnsitz in Belgien bleibt, in Promille */
export const BELGIEN_PROMILLE = 920;

export const freigestellt = (s: Pick<LohnStammdaten, "ausland">): boolean => s.ausland?.art === "dba" || s.ausland?.art === "ate";

const PAUSCHAL_GRUND = {
  schweiz: "Die 4,5 % begrenzen auch sie (Einführungsschreiben Rz 25)",
  belgien: "Ob die Minderung um 8 % auch sie betrifft, ist nicht geregelt",
  dba: "Auch sie entfällt mit der Freistellung",
  ate: "Auch sie entfällt mit der Freistellung",
} as const;

/** Fälle mit Auslandsbezug, die OpenBuch nicht rechnet; null, wenn nichts dagegen spricht */
export function auslandFehler(s: LohnStammdaten, posten: readonly Lohnposten[]): string | null {
  const a = s.ausland;
  if (!a) return null;
  if (a.nichtRechenbar) return a.nichtRechenbar;
  // Kirchensteuerpflichtig ist nur, wer im Land wohnt (Kirchensteuergesetze der Länder)
  if (s.konfession && !freigestellt(s))
    return "Wer im Ausland wohnt, zahlt keine deutsche Kirchensteuer. Nimm das Kirchensteuermerkmal in den Stammdaten heraus.";
  if (a.art === "wohnsitz") return null;
  if (a.art === "belgien" && s.art === "ggf")
    return "Die Minderung um 8 % gilt nicht für Geschäftsführer einer GmbH (Art. 16 DBA Belgien). Trag nur den Wohnsitz ein.";
  if (a.art === "belgien" && pauschalBesteuert(s))
    return "Ob die Minderung um 8 % auch die pauschale Lohnsteuer betrifft, ist nicht geregelt. Trag nur den Wohnsitz ein oder stell die Person auf die Steuermerkmale um.";
  const pauschal = posten.find((p) => p.steuer.startsWith("pauschal"));
  if (freigestellt(s) && pauschalBesteuert(s))
    return "Eine Freistellung von der Lohnsteuer neben pauschal versteuertem Lohn rechnet OpenBuch nicht. Lass die Person extern abrechnen.";
  if (a.art === "schweiz" && s.pauschal)
    return "Die 4,5 % begrenzen auch die pauschale Lohnsteuer (Einführungsschreiben Rz 25). Das rechnet OpenBuch nicht; stell die Person auf die Steuermerkmale um.";
  if (pauschal)
    return `„${pauschal.bezeichnung}“ mit pauschaler Lohnsteuer rechnet OpenBuch hier nicht: ${PAUSCHAL_GRUND[a.art]}. Trag den Bezug steuerpflichtig ein.`;
  return null;
}

/**
 * Begrenzt die Steuer eines Monats auf 4,5 % des steuerpflichtigen Lohns; Bruchteile eines Cents entfallen, damit sie nicht darüber
 * liegt. Die Ermäßigung geht zuerst auf den Solidaritätszuschlag (§ 5 SolZG).
 */
export function begrenzteSteuer(steuern: Steuern, lohn: Cents): Steuern {
  const hoechstens = Math.floor((lohn * SCHWEIZ_PROMILLE) / 1000);
  const lohnsteuer = Math.min(steuern.lohnsteuer, hoechstens);
  return { ...steuern, lohnsteuer, soli: Math.min(steuern.soli, hoechstens - lohnsteuer) };
}

/** Lohnsteuer abzüglich 8 %; Bruchteile eines Cents entfallen. Der Solidaritätszuschlag ist schon aus der geminderten gerechnet (`SOLZANTEIL`) */
const geminderteSteuer = (steuern: Steuern): Steuern => ({ ...steuern, lohnsteuer: Math.floor((steuern.lohnsteuer * BELGIEN_PROMILLE) / 1000) });

/** Steuer eines Monats oder Jahres, wie sie das Abkommen mit Belgien mindert und das mit der Schweiz begrenzt */
export const nachAbkommen = ({ ausland }: Pick<LohnStammdaten, "ausland">, lohn: Cents, steuern: Steuern): Steuern =>
  ausland?.art === "schweiz" ? begrenzteSteuer(steuern, lohn) : ausland?.art === "belgien" ? geminderteSteuer(steuern) : steuern;

/** Bestandteile, die nur wegen der Freistellung steuerfrei sind, mit ihrer Zeile der Bescheinigung */
export const mitFreistellung = (s: LohnStammdaten, bestandteile: readonly Bestandteil[]): Bestandteil[] =>
  bestandteile.map((b) =>
    freigestellt(s) && b.steuerpflichtig ? { ...b, steuerpflichtig: false, freistellung: s.ausland!.art === "ate" ? "16b" : "16a" } : b,
  );

/** Arbeitstage eines Jahres in Vollzeit, wenn der Arbeitsvertrag sie nicht nennt, bei fünf und sechs Tagen in der Woche */
const ARBEITSTAGE_VOLLZEIT = { 5: 240, 6: 280 } as const;

/**
 * Tage, an denen Grenzgänger aus der Schweiz im Jahr aus beruflichen Gründen nicht nach Hause kommen dürfen: 60, im angebrochenen Jahr
 * fünf je vollem Monat und einer je voller Woche der übrigen Tage. Wer nur an einzelnen Tagen der Woche arbeitet, darf es im Verhältnis
 * seiner Arbeitstage zu denen in Vollzeit, Urlaub nicht abgezogen (Protokoll zum DBA Schweiz, Nr. 5 Buchst. g und i, Neufassung
 * vom 8.7.2026, BGBl. 2026 II Nr. 135 S. 16).
 */
export function nichtrueckkehrGrenze(e: { jahr: number; eintritt: string; austritt: string | null; tageJeWoche: number; betriebTageJeWoche: 5 | 6 }): number {
  const monate = Array.from({ length: 12 }, (_, i) => {
    const { erster, letzter } = monatsgrenzen(e.jahr, i + 1);
    const von = [e.eintritt, erster].sort()[1]!;
    const bis = [e.austritt ?? letzter, letzter].sort()[0]!;
    return { voll: von === erster && bis === letzter, tage: von <= bis ? tageVon(von, bis).length : 0 };
  });
  const volle = monate.filter((m) => m.voll).length;
  const rest = monate.filter((m) => !m.voll).map((m) => m.tage);
  // Ohne vollen Monat dazwischen hängen die Tage zweier Monate zusammen
  const wochen = (volle === 0 ? [rest.reduce((s, n) => s + n, 0)] : rest).reduce((s, n) => s + Math.floor(n / 7), 0);
  const zeit = volle === 12 ? 60 : volle * 5 + wochen;
  if (e.tageJeWoche >= e.betriebTageJeWoche) return zeit;
  return Math.round((zeit * e.tageJeWoche * 52) / ARBEITSTAGE_VOLLZEIT[e.betriebTageJeWoche]);
}
