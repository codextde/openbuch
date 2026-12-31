import type { Kontenrahmen } from "../posting.ts";

/*
 * Eigenkapital einer eingetragenen Genossenschaft: Geschäftsguthaben der Mitglieder statt gezeichnetem Kapital, Ergebnisrücklagen
 * statt Gewinnrücklagen (§ 337 HGB). Konten nach DATEV 2026 (SKR03 Art.-Nr. 11174 S. 4, SKR04 Art.-Nr. 11175 S. 8 f.), Positionen
 * nach den HGB-Taxonomien 6.9 und 6.10. Rückständige Einzahlungen stehen nur als Vermerk, Konto und Gegenkonto heben sich auf.
 */

const GUTHABEN = "bs.eqLiab.equity.subscribed.coopPartners";
const RUECKLAGEN = "bs.eqLiab.equity.revenueRes";

const KONTEN: readonly (readonly [skr03: string, skr04: string, name: string, position: string])[] = [
  ["0810", "2901", "Geschäftsguthaben der verbleibenden Mitglieder", GUTHABEN],
  ["0811", "2902", "Geschäftsguthaben der ausscheidenden Mitglieder", GUTHABEN],
  ["0812", "2903", "Geschäftsguthaben aus gekündigten Geschäftsanteilen", GUTHABEN],
  ["0813", "2906", "Rückständige fällige Einzahlungen auf Geschäftsanteile, vermerkt", GUTHABEN],
  ["0815", "2907", "Gegenkonto rückständige fällige Einzahlungen auf Geschäftsanteile", GUTHABEN],
  ["0851", "2950", "Satzungsmäßige Rücklagen", `${RUECKLAGEN}.statutory`],
  ["0852", "2937", "Andere Ergebnisrücklagen", `${RUECKLAGEN}.otherCoop`],
];

const nummer = (kontenrahmen: Kontenrahmen, konto: (typeof KONTEN)[number]) => konto[kontenrahmen === "SKR03" ? 0 : 1];

const je = (feld: 2 | 3): Record<Kontenrahmen, Readonly<Record<string, string>>> => ({
  SKR03: Object.fromEntries(KONTEN.map((k) => [nummer("SKR03", k), k[feld]])),
  SKR04: Object.fromEntries(KONTEN.map((k) => [nummer("SKR04", k), k[feld]])),
});

/** Dieselben Konten in beiden Kontenrahmen */
export const GENOSSENSCHAFT_PAARE = KONTEN.map(([skr03, skr04]): [string, string] => [skr03, skr04]);

export const GENOSSENSCHAFT_KONTO_NAMEN = je(2);
export const GENOSSENSCHAFT_POSITIONEN = je(3);
