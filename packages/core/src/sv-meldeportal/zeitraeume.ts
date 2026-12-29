import { addDays } from "../holidays.ts";
import { monthOfDate, monthsBetween } from "../period.ts";
import { einzugsstelle, gerechneteBeitragsgruppen, gerechnetePersonengruppe } from "./beitragsnachweis.ts";
import type { MeldungenEingabe } from "./meldungen.ts";
import type { SvPerson } from "./typen.ts";

/* Meldezeiträume einer Beschäftigung: Wechselt Einzugsstelle, Beitrags- oder Personengruppe, endet einer (§ 12 Abs. 1 DEÜV). */

export const WECHSEL = { "1": "andere Einzugsstelle", "2": "andere Beitragsgruppe", "3": "andere Personengruppe" } as const;
type Wechsel = keyof typeof WECHSEL;

/**
 * Person mit den Merkmalen am Tag des Anlasses. Zeigt eine Abrechnung dieses Monats eine andere Beschäftigungsart als die
 * Stammdaten, gilt die Abrechnung: Für einen damals schon anders abgerechneten Monat entsteht keine Meldung an die neue Stelle.
 */
export function personAm(e: MeldungenEingabe, tag: string): SvPerson {
  const { year, month } = monthOfDate(tag);
  const stand = e.personImMonat?.(year, month) ?? e.person;
  const abgerechnet = e.abrechnungen.find((a) => a.jahr === year && a.monat === month)?.person;
  const p = abgerechnet && abgerechnet.lohn.art !== stand.lohn.art ? abgerechnet : stand;
  const { eintritt, austritt } = e.person.lohn;
  return {
    ...e.person,
    krankenkasse: p.krankenkasse,
    krankenkasseBetriebsnummer: p.krankenkasseBetriebsnummer,
    personengruppe: p.personengruppe,
    beitragsgruppen: p.beitragsgruppen,
    taetigkeitsschluessel: p.taetigkeitsschluessel,
    lohn: { ...p.lohn, eintritt, austritt },
  };
}

/** Schlüssel, mit denen gerechnet wird, auch wo eine ältere Abrechnung sie leer festhält */
const beitragsgruppe = (p: SvPerson) => p.beitragsgruppen || gerechneteBeitragsgruppen(p);
const personengruppe = (p: SvPerson) => p.personengruppe || gerechnetePersonengruppe(p);

/** Merkmale, deren Wechsel den Meldezeitraum teilt (§ 12 Abs. 1 DEÜV) */
export const merkmale = (p: SvPerson) => [p.lohn.art, einzugsstelle(p)?.betriebsnummer, personengruppe(p), beitragsgruppe(p)].join("|");

/** Letzte Ziffer des Meldegrunds: zuerst die Einzugsstelle, dann die Beitragsgruppe, sonst die Personengruppe */
function wechsel(alt: SvPerson, neu: SvPerson): Wechsel {
  if (einzugsstelle(alt)?.betriebsnummer !== einzugsstelle(neu)?.betriebsnummer) return "1";
  return beitragsgruppe(alt) !== beitragsgruppe(neu) ? "2" : "3";
}

/** Zeit mit denselben Merkmalen; `beginn` und `ende` sind null am Anfang und am Ende der versicherungspflichtigen Beschäftigung */
export interface Zeitraum {
  von: string;
  bis: string | null;
  beginn: Wechsel | null;
  ende: Wechsel | null;
}

/** Beschäftigung bis zum Tag `horizont`, geteilt nach § 12 Abs. 1 DEÜV; ohne Zeiten als Gesellschafter-Geschäftsführer */
export function zeitraeume(e: MeldungenEingabe, horizont: string): Zeitraum[] {
  const { eintritt, austritt } = e.person.lohn;
  const abschnitte = [{ von: eintritt, person: personAm(e, eintritt) }];
  for (const [jahr, monat] of monate(eintritt, austritt ?? horizont).slice(1)) {
    const von = `${jahr}-${String(monat).padStart(2, "0")}-01`;
    const person = personAm(e, von);
    if (merkmale(person) !== merkmale(abschnitte.at(-1)!.person)) abschnitte.push({ von, person });
  }
  const versichert = (i: number) => abschnitte[i] !== undefined && abschnitte[i].person.lohn.art !== "ggf";
  const zwischen = (i: number) => (versichert(i) && versichert(i + 1) ? wechsel(abschnitte[i]!.person, abschnitte[i + 1]!.person) : null);
  return abschnitte
    .map((a, i) => ({ von: a.von, bis: abschnitte[i + 1] ? addDays(abschnitte[i + 1]!.von, -1) : austritt, beginn: zwischen(i - 1), ende: zwischen(i) }))
    .filter((_, i) => versichert(i));
}

/** Monate von `von` bis `bis` (JJJJ-MM-TT), je als [jahr, monat] */
export function monate(von: string, bis: string): [number, number][] {
  return monthsBetween(monthOfDate(von), monthOfDate(bis)).map(({ year, month }): [number, number] => [year, month]);
}
