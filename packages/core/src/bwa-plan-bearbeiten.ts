import type { PlanKostenart } from "./bwa-plan.ts";
import { planWerte, type PlanZeile } from "./bwa-plan-zeilen.ts";
import { geschaetzt } from "./liquiditaet-planwerte.ts";
import { roundHalfAwayFromZero, type BasisPoints, type Cents } from "./money.ts";

/*
 * Einen Plan von Hand ändern (AU-056 bis AU-058) und als Grundlage für einen weiteren kopieren (AU-054, AU-059): reine Rechnungen auf
 * den Zeilen, gespeichert wird der ganze Plan.
 */

const istHandzeile = (kostenart: PlanKostenart) => (zeile: PlanZeile) => zeile.kostenart === kostenart && zeile.herkunft === "hand";

/** Der geltende Betrag einer Kostenart je Monat; `ohneHand`, was ohne den Betrag von Hand gälte. null, wo nichts geplant ist */
export function planBetraege(zeilen: readonly PlanZeile[], kostenart: PlanKostenart, monate: readonly string[], ohneHand = false): (Cents | null)[] {
  const eigene = zeilen.filter((z) => z.kostenart === kostenart && !(ohneHand && z.herkunft === "hand"));
  const jeMonat = new Map(planWerte(eigene, monate).map((w) => [w.monat, w.betrag]));
  return monate.map((monat) => jeMonat.get(monat) ?? null);
}

/**
 * Die Zeilen mit neuen Monatsbeträgen einer Kostenart. Was dem Vorschlag gleicht oder leer ist, bleibt beim Vorschlag und folgt ihm
 * weiter; ohne einen einzigen eigenen Betrag entfällt die Zeile von Hand.
 */
export function mitHandbetraegen(
  zeilen: readonly PlanZeile[],
  kostenart: PlanKostenart,
  monate: readonly string[],
  neu: readonly (Cents | null)[],
): PlanZeile[] {
  const vorschlag = planBetraege(zeilen, kostenart, monate, true);
  const betraege = monate.map((_, i) => (neu[i] === vorschlag[i] ? null : (neu[i] ?? null)));
  const bisher = zeilen.find(istHandzeile(kostenart));
  const uebrige = zeilen.filter((z) => z !== bisher);
  if (betraege.every((b) => b === null)) return uebrige;
  const steuersatz = bisher?.steuersatz ?? null;
  return [...uebrige, { kostenart, herkunft: "hand", herkunftId: null, bezeichnung: "", basis: null, betraege, ausgenommen: null, steuersatz }];
}

/** Verteilt einen Jahresbetrag gleichmäßig ab einem Monat; der Rest der Teilung geht auf die ersten Monate, davor steht 0 */
export function gleichmaessigAb(jahresbetrag: Cents, monate: number, ab = 0): Cents[] {
  const anzahl = monate - ab;
  const teil = Math.trunc(jahresbetrag / anzahl);
  const rest = jahresbetrag - teil * anzahl;
  return Array.from({ length: monate }, (_, i) => (i < ab ? 0 : teil + (i - ab < Math.abs(rest) ? Math.sign(rest) : 0)));
}

/**
 * Die Zeilen eines Plans in den Monaten eines anderen Jahres, je Kalendermonat. Die Veränderung gilt wie beim Vorschlag für Geschätztes,
 * eigene Positionen und Beträge von Hand, nicht für Verträge, Abschreibungen und Zinsen. Ein Monat, den der alte Plan nicht hat, ist 0.
 */
export function kopiertePlanzeilen(
  zeilen: readonly PlanZeile[],
  vonMonate: readonly string[],
  nachMonate: readonly string[],
  veraenderung: BasisPoints,
): PlanZeile[] {
  const stelle = new Map(vonMonate.map((monat, i) => [monat.slice(5, 7), i]));
  const je = nachMonate.map((monat) => stelle.get(monat.slice(5, 7)));
  return zeilen.map((zeile) => {
    const faktor = geschaetzt(zeile) ? 10_000 + veraenderung : 10_000;
    const betrag = (i: number | undefined): Cents | null => {
      const alt = i === undefined ? undefined : zeile.betraege[i];
      if (alt == null) return zeile.herkunft === "hand" ? null : 0;
      return roundHalfAwayFromZero((alt * faktor) / 10_000);
    };
    const { basis } = zeile;
    return { ...zeile, basis: basis && je.map((i) => (i === undefined ? 0 : (basis[i] ?? 0))), betraege: je.map(betrag) };
  });
}

/** Veränderung von `davor` auf `zuletzt`, auf Zehntelprozent; null, wenn sie nichts aussagt: ohne Vergleich, mit wechselndem Vorzeichen, außerhalb der Grenzen des Reglers */
export function planVeraenderung(zuletzt: Cents, davor: Cents): BasisPoints | null {
  if (davor === 0 || Math.sign(zuletzt) !== Math.sign(davor)) return null;
  const rate = roundHalfAwayFromZero(((zuletzt - davor) * 1_000) / davor) * 10;
  return rate > 100_000 ? null : rate;
}
