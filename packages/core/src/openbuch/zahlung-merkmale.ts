import { words } from "../matching-text.ts";
import type { Cents } from "../money.ts";
import { formNenntNummer, type Nummernform, nummernform, zweckform } from "./rechnungsnummer.ts";

/*
 * Was der Abgleich aus Namen, Nummern und Verwendungszweck liest, je Abbuchung und Rechnung einmal: Bei einigen Hundert
 * offenen Belegen und Tausenden Abbuchungen stünden dieselben Texte sonst Millionen Mal vor denselben Ausdrücken.
 */

/** Die Bank schreibt Umlaute oft aus */
export const woerter = (name: string) => words(name.toLowerCase().replace(/[äöüß]/g, (z) => ({ ä: "ae", ö: "oe", ü: "ue" })[z] ?? "ss"));

export const enthaelt = (viele: ReadonlySet<string>, wenige: ReadonlySet<string>) => wenige.size > 0 && [...wenige].every((w) => viele.has(w));

/** Was Lieferanten an ihren Namen hängen und ein Zahlungsdienst weglässt */
const ZUSAETZE = new Set("limited pty llc corp corporation sarl gbr deutschland germany europe ireland international".split(" "));
export const ohneZusaetze = (name: ReadonlySet<string>) => new Set([...name].filter((w) => !ZUSAETZE.has(w)));

/** Die Wörter einer Abbuchung */
export interface Textmerkmale {
  namen: ReadonlySet<string>;
  zweck: ReadonlySet<string>;
  /** Nach „bei“, ohne Nummern */
  haendler: ReadonlySet<string>;
}

const haendlerAus = (zweck: string) => new Set([...woerter(/\bbei\s+([^,]+)/i.exec(zweck)?.[1] ?? "")].filter((w) => !/\d/.test(w)));

export const textmerkmale = ({ name, purpose }: { name: string; purpose: string }): Textmerkmale => ({
  namen: woerter(name),
  zweck: woerter(purpose),
  haendler: haendlerAus(purpose),
});

/** Ergebnis je Schlüssel; gehört dem einen Aufruf, der ihn anlegt */
export function gemerkt<K, V>(rechnen: (schluessel: K) => V): (schluessel: K) => V {
  const werte = new Map<K, V>();
  return (schluessel) => {
    if (!werte.has(schluessel)) werte.set(schluessel, rechnen(schluessel));
    return werte.get(schluessel)!;
  };
}

export function jeBetrag<T>(eintraege: readonly T[], betraege: (eintrag: T) => Iterable<Cents>): ReadonlyMap<Cents, T[]> {
  const index = new Map<Cents, T[]>();
  for (const eintrag of eintraege)
    for (const betrag of new Set(betraege(eintrag))) {
      const gleiche = index.get(betrag);
      if (gleiche) gleiche.push(eintrag);
      else index.set(betrag, [eintrag]);
    }
  return index;
}

/** Sucht zu einem Verwendungszweck, wessen Nummer er nennt; verglichen wird nur, was auf dasselbe Zeichen endet */
export function nummernsuche<T>(eintraege: readonly T[], nummern: (eintrag: T) => readonly string[]): (zweck: string) => ReadonlySet<T> {
  const jeEnde = new Map<string, { form: Nummernform; eintrag: T }[]>();
  for (const eintrag of eintraege)
    for (const nummer of nummern(eintrag)) {
      const form = nummernform(nummer);
      const ende = form.verbunden.at(-1);
      if (!ende || !form.mitZahl) continue;
      const gleiche = jeEnde.get(ende);
      if (gleiche) gleiche.push({ form, eintrag });
      else jeEnde.set(ende, [{ form, eintrag }]);
    }
  return (zweck) => {
    const zerlegt = zweckform(zweck);
    return new Set(
      [...zerlegt.enden].flatMap((ende) => (jeEnde.get(ende) ?? []).flatMap(({ form, eintrag }) => (formNenntNummer(zerlegt, form) ? [eintrag] : []))),
    );
  };
}
