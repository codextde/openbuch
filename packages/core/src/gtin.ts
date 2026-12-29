import { type UnitLabel, UNITS } from "./invoice.ts";

/** Art eines Artikels: Lieferung oder sonstige Leistung */
export const ARTICLE_KINDS = ["produkt", "dienstleistung"] as const;
export type ArticleKind = (typeof ARTICLE_KINDS)[number];

const DIENSTLEISTUNG = new Set<string>(["Std.", "Tag", "Monat", "Psch.", "km"] satisfies UnitLabel[]);

/** Art, wenn sie niemand nennt: nach der Einheit wie beim Einführen der Art (editor_0004) */
export const artikelartNachEinheit = (unit: string): ArticleKind =>
  DIENSTLEISTUNG.has(unit) || (!Object.hasOwn(UNITS, unit) && /^(?:std|h|stunden?|min\.?|tage?|monate?|jahre?|pauschal)$/i.test(unit))
    ? "dienstleistung"
    : "produkt";

/** GTIN ohne Leerzeichen und Bindestriche, wie sie auf der Packung stehen */
export const kompakteGtin = (text: string): string => text.replace(/[\s-]/g, "");

/** GS1: Ziffern von rechts abwechselnd mal 3 und 1, die Prüfziffer ergänzt die Summe auf den nächsten Zehner */
function pruefziffer(ziffern: string): number {
  const summe = [...ziffern].reverse().reduce((bisher, ziffer, i) => bisher + Number(ziffer) * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (summe % 10)) % 10;
}

/** Was an der GTIN (EAN) nicht stimmt; leer ist erlaubt */
export function gtinProblem(gtin: string): string | null {
  if (gtin === "") return null;
  if (!/^\d+$/.test(gtin)) return "Die GTIN besteht nur aus Ziffern.";
  if (![8, 12, 13, 14].includes(gtin.length)) return `Eine GTIN hat 8, 12, 13 oder 14 Ziffern, diese hat ${gtin.length}.`;
  return pruefziffer(gtin.slice(0, -1)) === Number(gtin.at(-1)) ? null : "Die Prüfziffer der GTIN stimmt nicht; vergleiche sie mit der Packung.";
}

/**
 * Vorschlag für die nächste Artikelnummer: die höchste Zahl am Ende, mit dem Text davor und gleich vielen Stellen. Null, solange
 * keine Nummer auf eine Zahl endet.
 */
export function naechsteArtikelnummer(nummern: readonly string[]): string | null {
  const zaehler = nummern.flatMap((nummer) => {
    const match = /^(.*?)(\d{1,12})$/.exec(nummer.trim());
    return match ? [{ vorne: match[1]!, zahl: Number(match[2]), stellen: match[2]!.length }] : [];
  });
  // Die Reihe mit den meisten Artikeln gibt den Ton an, nicht eine einzelne lange Nummer wie eine EAN
  const reihen = new Map<string, typeof zaehler>();
  for (const eintrag of zaehler) reihen.set(eintrag.vorne.toLowerCase(), [...(reihen.get(eintrag.vorne.toLowerCase()) ?? []), eintrag]);
  const [groesste] = [...reihen.values()].sort((a, b) => b.length - a.length);
  if (!groesste) return null;
  const letzte = groesste.reduce((a, b) => (b.zahl > a.zahl ? b : a));
  return `${letzte.vorne}${String(letzte.zahl + 1).padStart(letzte.stellen, "0")}`;
}
