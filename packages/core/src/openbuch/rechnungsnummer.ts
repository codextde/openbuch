import { KEINE_NUMMER, nenntAndereRechnung } from "../matching-text.ts";
import { ohneUnsichtbares } from "../unsichtbar.ts";

/*
 * Dieselbe Rechnungsnummer, verschieden geschrieben oder gelesen: Groß- und Kleinschreibung, Leer- und Satzzeichen, Vorsätze wie
 * „RE“ oder „Rechnung“ und führende Nullen zählen nicht, und die kürzere darf das Ende der längeren sein.
 */

const VORSAETZE = new Set(
  "rechnung rechnungsnummer rechnungsnr rechnungs rechn rech rnr re rg inv invoice beleg belegnr belegnummer nr no nummer number".split(" "),
);

/** Buchstaben und Ziffern als Blöcke: „RE-2026-0077“ sind „re“, „2026“ und „0077“ */
const bloecke = (text: string): string[] =>
  ohneUnsichtbares(text)
    .toLowerCase()
    .match(/\p{L}+|\d+/gu) ?? [];
const ohneNullen = (block: string) => block.replace(/^0+(?=\d)/, "");
const zahl = (block: string) => /\d/.test(block);

function ohneVorsatz(teile: readonly string[]): string[] {
  const ab = teile.findIndex((t) => !VORSAETZE.has(t));
  return teile.slice(ab < 0 ? teile.length : ab);
}

const endetMit = (lang: readonly string[], kurz: readonly string[]) =>
  kurz.length > 0 && kurz.length <= lang.length && kurz.every((t, i) => ohneNullen(t) === ohneNullen(lang[lang.length - kurz.length + i]!));

/** So viele Zeichen braucht ein Ende, das nicht mit einem Block der anderen Nummer beginnt: „0077“ in „20260077“ */
const ENDE_IM_BLOCK = 4;

export function gleicheRechnungsnummer(a: string, b: string): boolean {
  const [lang, kurz] = [ohneVorsatz(bloecke(a)), ohneVorsatz(bloecke(b))].sort((x, y) => y.join("").length - x.join("").length) as [string[], string[]];
  const [ganz, ende] = [ohneNullen(lang.join("")), ohneNullen(kurz.join(""))];
  if (ende === "") return false;
  if (ganz === ende) return true;
  if (!kurz.some(zahl)) return false;
  return endetMit(lang, kurz) || (kurz.join("").length >= ENDE_IM_BLOCK && ganz.endsWith(ende));
}

/** Ein Jahr allein ist als Nummer zu schwach: „Miete 2026“ nennt keine Rechnung 2026 */
const NUR_JAHR = /^20\d\d$/;

/** Nennt der Verwendungszweck diese Rechnungsnummer, ganz oder nur ihr Ende („Rechnung 77“ für RE-2026-0077)? */
export function zweckNenntNummer(zweck: string, nummer: string): boolean {
  const gesucht = ohneVorsatz(bloecke(nummer));
  if (!gesucht.some(zahl)) return false;
  const text = bloecke(zweck);
  const schwach = gesucht.join("").length < 3 || (gesucht.length === 1 && NUR_JAHR.test(gesucht[0]!));
  const alsGanzes = text.some((_, i) => {
    if (!gesucht.every((t, k) => ohneNullen(t) === ohneNullen(text[i + k] ?? ""))) return false;
    return !schwach || (gesucht.length > 1 && !zahl(gesucht[0]!)) || VORSAETZE.has(text[i - 1] ?? "") || ohneVorsatz(text).length === gesucht.length;
  });
  if (alsGanzes) return true;
  const worte = zweck.split(/[\s,;()]+/).filter(Boolean);
  return worte.some((wort, i) => {
    if (!zahl(wort) || KEINE_NUMMER.test(wort.toLowerCase())) return false;
    const kurz = Math.min(ohneVorsatz(bloecke(wort)).join("").length, gesucht.join("").length);
    const nachVorsatz = bloecke(worte[i - 1] ?? "").some((t) => VORSAETZE.has(t));
    return kurz >= (nachVorsatz ? 1 : 3) && gleicheRechnungsnummer(wort, nummer);
  });
}

/** Aufbau einer Nummer: Buchstaben, wie sie sind, je Ziffer eine 9 */
const aufbau = (teile: readonly string[]) => teile.map((t) => (zahl(t) ? "9".repeat(t.length) : t)).join("-");

/** Nennt der Verwendungszweck eine andere Rechnung als diese, mit dem Wort davor oder in derselben Schreibweise („R-78“ statt „R-77“)? */
export function zweckNenntAndereNummer(zweck: string, nummer: string): boolean {
  if (nummer.trim() === "" || zweckNenntNummer(zweck, nummer)) return false;
  if (nenntAndereRechnung(zweck, nummer)) return true;
  const teile = bloecke(nummer);
  if (teile.length < 2 || !teile.some(zahl)) return false;
  const muster = aufbau(teile);
  const text = bloecke(zweck);
  // Nur aus Ziffernblöcken setzte sich sonst auch ein Datum mit dem nächsten Wort zu einer Nummer zusammen
  if (teile.some((t) => !zahl(t)) && text.some((_, i) => aufbau(text.slice(i, i + teile.length)) === muster)) return true;
  return zweck.split(/[\s,;()]+/).some((wort) => !KEINE_NUMMER.test(wort.toLowerCase()) && aufbau(bloecke(wort)) === muster);
}

/** Ein eingetragener Verwendungszweck, der nur aus einer Rechnungsnummer besteht („R-77“, „Rechnung 4711“); sonst null */
export function nummerImZweck(zweck: string): string | null {
  const wort = zweck.trim().split(/\s+/).at(-1) ?? "";
  const davor = bloecke(zweck.trim().slice(0, -wort.length));
  return zahl(wort) && !KEINE_NUMMER.test(wort.toLowerCase()) && davor.every((t) => VORSAETZE.has(t)) ? wort : null;
}
