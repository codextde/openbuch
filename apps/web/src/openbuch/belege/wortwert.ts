import { compactIban, isValidIban, MONTHS, normalizeUstId, parseDateSearch, parseEuro, ustIdAufbauProblem, ustIdProblem } from "@haben/core";

/*
 * Was in einem Stück Text aus dem Beleg steht: Tage, Beträge, IBAN und USt-IdNr. Ein Rahmen um „Gesamtbetrag 119,00 €“ oder
 * „Rechnungsdatum: 14. Dezember 2026“ trifft die Beschriftung oft mit, und erkannter Text hat kleine Lesefehler.
 */

/** Januar bis Dezember nach den ersten drei Buchstaben, dazu die Kürzel und englischen Namen, die anders beginnen */
const MONATE: Record<string, number> = {
  ...Object.fromEntries(MONTHS.map((name, i) => [name.slice(0, 3).toLowerCase(), i + 1])),
  mrz: 3,
  mar: 3,
  may: 5,
  oct: 10,
  dec: 12,
};
const MONATSNAME = "(\\p{L}{3})\\p{L}*\\.?";

/** 26 → 2026 */
const jahr = (text: string) => (text.length === 2 ? `20${text}` : text);
const tag = (t: string, m: string | number | undefined, j: string) => (m === undefined ? null : parseDateSearch(`${t}.${m}.${jahr(j)}`));
const monat = (name: string) => MONATE[name.toLowerCase()];

/** Mit Schrägstrich steht der Tag je nach Land vorn oder hinten: nur, wo es eindeutig ist */
function mitSchraegstrich(a: string, b: string, j: string): string | null {
  if (Number(a) <= 12 && Number(b) <= 12 && a !== b) return null;
  return tag(a, b, j) ?? tag(b, a, j);
}

type Lesart = [RegExp, (...teile: string[]) => string | null];
const TAGE: Lesart[] = [
  [/(?<![\d.])(\d{1,2})\s?\.\s?(\d{1,2})\s?\.\s?(\d{4}|\d{2})(?!\d)/g, (t, m, j) => tag(t!, m!, j!)],
  [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (j, m, t) => parseDateSearch(`${j}-${m}-${t}`)],
  [/(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/g, (a, b, j) => mitSchraegstrich(a!, b!, j!)],
  [new RegExp(`(?<!\\d)(\\d{1,2})\\.?\\s?${MONATSNAME}\\s?(\\d{4})(?!\\d)`, "gu"), (t, m, j) => tag(t!, monat(m!), j!)],
  [new RegExp(`(?<!\\p{L})${MONATSNAME}\\s?(\\d{1,2}),?\\s(\\d{4})(?!\\d)`, "gu"), (m, t, j) => tag(t!, monat(m!), j!)],
];

/** Die Tage im Text als ISO-Datum, in ihrer Reihenfolge und jeder einmal */
export function tageImText(text: string): string[] {
  const treffer = TAGE.flatMap(([muster, lesen]) => [...text.matchAll(muster)].map((t) => ({ ort: t.index, tag: lesen(...t.slice(1)) })));
  return [...new Set(treffer.toSorted((a, b) => a.ort - b.ort).flatMap(({ tag: iso }) => (iso ? [iso] : [])))];
}

const einziges = <T>(liste: readonly T[]): T | null => (liste.length === 1 ? liste[0]! : null);

/** Der Tag, wenn genau einer im Text steht */
export const tagImText = (text: string): string | null => einziges(tageImText(text));

/** „1.234,56“, „12,50“ und englisch „1,234.56“, das Minus davor oder dahinter. Ein Leerzeichen trennt: „3 420,00“ sind drei Stück zu 420 */
const BETRAG = /(?<![\d.,])([-−–])?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}|(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(?!\d)(?![.,]\d)([-−–](?!\s?\d))?/g;

const deutsch = (zahl: string) => (/\.\d{2}$/.test(zahl) ? zahl.replaceAll(",", "").replace(".", ",") : zahl);

/** Der Betrag als Eingabe für das Feld, wenn genau einer im Text steht */
export function betragImText(text: string): string | null {
  const betraege = [...text.matchAll(BETRAG)].map(([, davor, zahl, dahinter]) => `${davor || dahinter ? "-" : ""}${deutsch(zahl!)}`);
  const lesbar = betraege.filter((betrag) => parseEuro(betrag) !== null);
  return einziges([...new Set(lesbar)]);
}

/** Länge je Land laut IBAN-Register (ISO 13616); ohne sie passte zufällig auch ein zu langes oder zu kurzes Stück */
// biome-ignore format: eine Tabelle
const LAENGEN: Record<string, number> = {
  AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28,
  IE: 22, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24,
};
/** Was die Texterkennung in Ziffern verwechselt; die Prüfziffer entscheidet, ob es stimmt */
const ALS_ZIFFER: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", B: "8" };

function ibanAb(text: string): string | null {
  const land = text.slice(0, 2);
  const roh = text.slice(0, LAENGEN[land]);
  if (roh.length !== LAENGEN[land]) return null;
  if (isValidIban(roh)) return roh;
  // Nur wo nach dem Land ausschließlich Ziffern stehen, wie in Deutschland und Österreich
  const berichtigt = land + [...roh.slice(2)].map((z) => ALS_ZIFFER[z] ?? z).join("");
  return (land === "DE" || land === "AT") && isValidIban(berichtigt) ? berichtigt : null;
}

/** Gültige IBAN im Text, auch in Vierergruppen; jede einmal */
export function ibansImText(text: string): string[] {
  const gefunden = text.split("\n").flatMap((zeile) => {
    const kompakt = compactIban(zeile);
    return [...kompakt.matchAll(/(?=([A-Z]{2}[0-9A-Z]{13}))/g)].flatMap(({ index }) => ibanAb(kompakt.slice(index)) ?? []);
  });
  return [...new Set(gefunden)];
}

/** Aufbau eines Mitgliedstaats, nicht nur zwei Buchstaben und Ziffern: „RE2026081“ ist eine Rechnungsnummer */
const istUstId = (ustId: string) => /^DE\d{9}$/.test(ustId) || (ustIdProblem(ustId, "L") === null && ustIdAufbauProblem(ustId) === null);

/** Die USt-IdNr., wenn genau eine im Text steht, auch mit Leerzeichen in der deutschen */
export function ustIdImText(text: string): string | null {
  const gross = text.toUpperCase();
  const stuecke = [...gross.matchAll(/(?<![A-Z0-9])(?:DE(?:\s?\d){9}(?!\d)|[A-Z]{2}[A-Z0-9+*]{7,12}(?![A-Z0-9]))/g)].map(([stueck]) => normalizeUstId(stueck));
  return einziges([...new Set(stuecke.filter(istUstId))]);
}
