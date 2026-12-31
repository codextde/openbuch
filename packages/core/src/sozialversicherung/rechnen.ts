import type { BasisPoints, Cents } from "../money.ts";
import type { SvWerteVoll } from "./werte-beschaeftigt.ts";

/**
 * Rechenschritte mit ganzen Zahlen (`bigint`), ohne Gleitkomma. § 1 Abs. 2 BVV
 * (https://www.gesetze-im-internet.de/beitrvv/__1.html): „Die Rechengänge werden ohne Rundung der einzelnen
 * Zwischenergebnisse durchgeführt. Das Gesamtergebnis wird auf zwei Dezimalstellen berechnet; die zweite
 * Dezimalstelle wird um 1 erhöht, wenn sich in der dritten Dezimalstelle eine der Zahlen 5 bis 9 ergibt.“
 */

/** zaehler / nenner für nicht negative Werte, kaufmännisch auf eine ganze Zahl gerundet */
function rundeBruch(zaehler: bigint, nenner: bigint): number {
  return Number((2n * zaehler + nenner) / (2n * nenner));
}

/** Anteil eines Monatsbetrags für die Sozialversicherungstage eines Teilmonats, der Monat zu 30 Tagen */
export const anteilig = (betrag: Cents, svTage: number): Cents => (svTage === 30 ? betrag : rundeBruch(BigInt(betrag) * BigInt(svTage), 30n));

/** Beitrag auf `basis` zum Satz `satz` / `teiler`; `teiler` 2 ergibt den halben Satz */
export function beitrag(basis: Cents, satz: BasisPoints, teiler = 1): Cents {
  return rundeBruch(BigInt(basis) * BigInt(satz), 10_000n * BigInt(teiler));
}

/**
 * Beitrag, den Arbeitgeber und Beschäftigter je zur Hälfte tragen: halber Satz auf das Entgelt, gerundet, die
 * Hälfte trägt jeder (§ 2 Abs. 1 Satz 1 BVV, https://www.gesetze-im-internet.de/beitrvv/__2.html: „Anwendung des
 * halben Beitragssatzes … und anschließender Verdoppelung des gerundeten Ergebnisses“).
 */
export function haelftig(basis: Cents, satz: BasisPoints): { an: Cents; ag: Cents } {
  const haelfte = beitrag(basis, satz, 2);
  return { an: haelfte, ag: haelfte };
}

/**
 * Beitragspflichtige Einnahme im Übergangsbereich für den Gesamtbeitrag, § 20 Abs. 2a Satz 1 SGB IV
 * (https://www.gesetze-im-internet.de/sgb_4/__20.html; die Formel steht dort als Bild):
 * F × G + ([OG / (OG − G)] − [G / (OG − G)] × F) × (AE − G), G Geringfügigkeitsgrenze, OG obere Grenze, AE Entgelt.
 * Auf einen Nenner gebracht und erst am Ende auf Cent gerundet (§ 20 Abs. 2a Satz 8 SGB IV mit §§ 121 und 123 SGB VI);
 * F wie bekannt gemacht mit vier Dezimalstellen.
 */
export function uebergangGesamt(entgelt: Cents, w: SvWerteVoll): Cents {
  const [ae, g, og, f] = [entgelt, w.geringfuegigkeitsgrenze, w.uebergangsbereichBis, w.faktorF].map(BigInt) as [bigint, bigint, bigint, bigint];
  const zaehler = f * g * (og - g) + (10_000n * og - g * f) * (ae - g);
  return rundeBruch(zaehler, 10_000n * (og - g));
}

/** Anteil einer Beschäftigung an einem Betrag für alle, nach dem Verhältnis der Entgelte */
export const verhaeltnis = (betrag: Cents, teil: Cents, summe: Cents): Cents =>
  teil === summe ? betrag : rundeBruch(BigInt(betrag) * BigInt(teil), BigInt(summe));

/**
 * Entgelt, das bei mehreren Beschäftigungen auf diese entfällt, wenn sie zusammen über einer Beitragsbemessungsgrenze liegen: jedes
 * höchstens mit der Grenze, dann nach dem Verhältnis gekürzt (§ 22 Abs. 2 SGB IV)
 */
export function anteilAnGrenze(entgelt: Cents, andere: readonly Cents[], grenze: Cents): Cents {
  const eigenes = Math.min(entgelt, grenze);
  const summe = andere.reduce((s, n) => s + Math.min(n, grenze), eigenes);
  return summe <= grenze ? eigenes : verhaeltnis(grenze, eigenes, summe);
}

/** Beitragspflichtige Einnahme im Übergangsbereich für den Anteil des Beschäftigten, § 20 Abs. 2a Satz 6 SGB IV: OG / (OG − G) × (AE − G) */
export function uebergangArbeitnehmer(entgelt: Cents, w: SvWerteVoll): Cents {
  const [ae, g, og] = [entgelt, w.geringfuegigkeitsgrenze, w.uebergangsbereichBis].map(BigInt) as [bigint, bigint, bigint];
  return rundeBruch(og * (ae - g), og - g);
}
