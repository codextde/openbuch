import { addDays } from "../holidays.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import { monthOfDate, monthsBetween } from "../period.ts";
import { einzugsstelle, gerechneteBeitragsgruppen, gerechnetePersonengruppe } from "./beitragsnachweis.ts";
import type { MeldungenEingabe } from "./abschnitte.ts";
import type { SvAnlass, SvPerson } from "./typen.ts";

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
  /** 4: länger als einen Monat unbezahlt frei (§ 7 Abs. 3 Satz 1 SGB IV), 6: ein anderes Programm rechnet weiter ab */
  ende: Wechsel | "4" | "6" | null;
  /** Neuer Beginn nach einer Abmeldung, ohne dass sich ein Merkmal geändert hat */
  fortsetzung?: "4" | "6";
}

/** Tag, an dem die Beschäftigung ohne Entgelt nach einem Monat als beendet gilt; null, wenn die Freistellung kürzer ist */
export function endeDesFortbestands(von: string, bis: string | null): string | null {
  const { year, month } = monthOfDate(von);
  const letzter = monatsgrenzen(month === 12 ? year + 1 : year, (month % 12) + 1).letzter;
  const gleicherTag = `${letzter.slice(0, 8)}${von.slice(8)}`;
  const ende = gleicherTag > letzter ? letzter : addDays(gleicherTag, -1);
  return bis === null || bis > ende ? ende : null;
}

interface Schnitt {
  letzter: string;
  weiter: string | null;
  art: "4" | "6";
}

function schnitte(anlaesse: readonly SvAnlass[]): Schnitt[] {
  return anlaesse.flatMap((a): Schnitt[] => {
    if (a.art === "systemwechsel") return [{ letzter: addDays(a.von, -1), weiter: a.von, art: "6" }];
    const letzter = a.art === "unbezahlt" ? endeDesFortbestands(a.von, a.bis) : null;
    return letzter ? [{ letzter, weiter: a.bis && addDays(a.bis, 1), art: "4" }] : [];
  });
}

/** Teilt die Zeiträume dort, wo die Beschäftigung ohne geändertes Merkmal ab- und wieder angemeldet wird */
const geschnitten = (liste: Zeitraum[], anlaesse: readonly SvAnlass[]): Zeitraum[] =>
  schnitte(anlaesse).reduce(
    (stand, { letzter, weiter, art }) =>
      stand.flatMap((z) => {
        if (letzter < z.von || (z.bis !== null && letzter >= z.bis)) return [z];
        const rest: Zeitraum[] = weiter && (z.bis === null || weiter <= z.bis) ? [{ ...z, von: weiter, beginn: "3", fortsetzung: art }] : [];
        return [{ ...z, bis: letzter, ende: art }, ...rest];
      }),
    liste,
  );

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
  const liste = abschnitte
    .map(
      (a, i): Zeitraum => ({ von: a.von, bis: abschnitte[i + 1] ? addDays(abschnitte[i + 1]!.von, -1) : austritt, beginn: zwischen(i - 1), ende: zwischen(i) }),
    )
    .filter((_, i) => versichert(i));
  return geschnitten(liste, e.anlaesse ?? []);
}

/** Monate von `von` bis `bis` (JJJJ-MM-TT), je als [jahr, monat] */
export function monate(von: string, bis: string): [number, number][] {
  return monthsBetween(monthOfDate(von), monthOfDate(bis)).map(({ year, month }): [number, number] => [year, month]);
}
