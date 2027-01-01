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

/** Eine Nummer, zerlegt; beim Abgleich steht sie vielen Verwendungszwecken gegenüber */
export interface Nummernform {
  teile: readonly string[];
  /** Dieselben ohne führende Nullen */
  bloecke: readonly string[];
  verbunden: string;
  ohneNullen: string;
  mitZahl: boolean;
}

export function nummernform(nummer: string): Nummernform {
  const teile = ohneVorsatz(bloecke(nummer));
  const verbunden = teile.join("");
  return { teile, bloecke: teile.map(ohneNullen), verbunden, ohneNullen: ohneNullen(verbunden), mitZahl: teile.some(zahl) };
}

const endetMit = (lang: readonly string[], kurz: readonly string[]) =>
  kurz.length > 0 && kurz.length <= lang.length && kurz.every((t, i) => t === lang[lang.length - kurz.length + i]);

/** So viele Zeichen braucht ein Ende, das nicht mit einem Block der anderen Nummer beginnt: „0077“ in „20260077“ */
const ENDE_IM_BLOCK = 4;

export function gleicheForm(a: Nummernform, b: Nummernform): boolean {
  const [lang, kurz] = b.verbunden.length > a.verbunden.length ? [b, a] : [a, b];
  if (kurz.ohneNullen === "") return false;
  if (lang.ohneNullen === kurz.ohneNullen) return true;
  if (!kurz.mitZahl) return false;
  return endetMit(lang.bloecke, kurz.bloecke) || (kurz.verbunden.length >= ENDE_IM_BLOCK && lang.ohneNullen.endsWith(kurz.ohneNullen));
}

export const gleicheRechnungsnummer = (a: string, b: string): boolean => gleicheForm(nummernform(a), nummernform(b));

/** Ein Jahr allein ist als Nummer zu schwach: „Miete 2026“ nennt keine Rechnung 2026 */
const NUR_JAHR = /^20\d\d$/;

/** Ein Verwendungszweck, zerlegt */
export interface Zweckform {
  text: readonly string[];
  bloecke: readonly string[];
  /** So viele Blöcke bleiben ohne einen Vorsatz wie „Rechnung“ */
  laenge: number;
  worte: readonly { form: Nummernform; nachVorsatz: boolean }[];
  /** Letzte Zeichen aller Blöcke: Eine Nummer, die der Zweck nennt, endet mit einem davon */
  enden: ReadonlySet<string>;
}

export function zweckform(zweck: string): Zweckform {
  const text = bloecke(zweck);
  const roh = zweck.split(/[\s,;()]+/).filter(Boolean);
  const worte = roh.flatMap((wort, i) => {
    if (!zahl(wort) || KEINE_NUMMER.test(wort.toLowerCase())) return [];
    return [{ form: nummernform(wort), nachVorsatz: bloecke(roh[i - 1] ?? "").some((t) => VORSAETZE.has(t)) }];
  });
  const enden = new Set([...text, ...worte.map((w) => w.form.verbunden)].flatMap((t) => t.at(-1) ?? []));
  return { text, bloecke: text.map(ohneNullen), laenge: ohneVorsatz(text).length, worte, enden };
}

export function formNenntNummer({ text, bloecke, laenge, worte, enden }: Zweckform, gesucht: Nummernform): boolean {
  if (!gesucht.mitZahl || !enden.has(gesucht.verbunden.at(-1)!)) return false;
  const { teile, verbunden } = gesucht;
  const schwach = verbunden.length < 3 || (teile.length === 1 && NUR_JAHR.test(teile[0]!));
  const alsGanzes = text.some((_, i) => {
    if (!gesucht.bloecke.every((t, k) => t === (bloecke[i + k] ?? ""))) return false;
    return !schwach || (teile.length > 1 && !zahl(teile[0]!)) || VORSAETZE.has(text[i - 1] ?? "") || laenge === teile.length;
  });
  if (alsGanzes) return true;
  return worte.some(({ form, nachVorsatz }) => Math.min(form.verbunden.length, verbunden.length) >= (nachVorsatz ? 1 : 3) && gleicheForm(form, gesucht));
}

/** Nennt der Verwendungszweck diese Rechnungsnummer, ganz oder nur ihr Ende („Rechnung 77“ für RE-2026-0077)? */
export const zweckNenntNummer = (zweck: string, nummer: string): boolean => formNenntNummer(zweckform(zweck), nummernform(nummer));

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
