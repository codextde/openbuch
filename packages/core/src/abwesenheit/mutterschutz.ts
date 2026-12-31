import { addDays } from "../holidays.ts";
import type { Cents } from "../money.ts";
import { spaeter, tageVon } from "./tage.ts";

/*
 * Mutterschutz: Schutzfristen (§ 3 MuSchG, https://www.gesetze-im-internet.de/muschg_2018/__3.html) und Zuschuss zum
 * Mutterschaftsgeld (§ 20 MuSchG, https://www.gesetze-im-internet.de/muschg_2018/__20.html).
 */

const VOR_DER_GEBURT = 6 * 7;
const NACH_DER_GEBURT = { normal: 8 * 7, verlaengert: 12 * 7 };

/** Schutzfrist nach einer Fehlgeburt ab dieser Schwangerschaftswoche in Wochen (§ 3 Abs. 5 MuSchG, seit 1.6.2025) */
export const FEHLGEBURT_WOCHEN = { 13: 2, 17: 6, 20: 8 } as const;
export type Fehlgeburt = keyof typeof FEHLGEBURT_WOCHEN;

export interface Geburt {
  /** Voraussichtlicher Tag der Entbindung laut Praxis oder Hebamme */
  termin?: string | undefined;
  /** Tatsächlicher Tag, auch der einer Fehlgeburt */
  geburt?: string | undefined;
  /** Früh- oder Mehrlingsgeburt oder Kind mit Behinderung: zwölf Wochen (§ 3 Abs. 2 Satz 2 MuSchG) */
  verlaengert?: boolean | undefined;
  fehlgeburt?: Fehlgeburt | undefined;
}

const tageBis = (von: string, bis: string) => tageVon(von, bis).length - 1;

/**
 * Erster und letzter Tag der Schutzfrist; null ohne Termin und Geburt. Kommt das Kind vor dem Termin, zählen die Tage davor,
 * die es nicht mehr gab, danach dazu (§ 3 Abs. 2 Satz 3 MuSchG); kommt es später, bleibt es bei acht oder zwölf Wochen danach.
 */
export function schutzfrist({ termin, geburt, verlaengert, fehlgeburt }: Geburt): { von: string; bis: string } | null {
  if (fehlgeburt) return geburt ? { von: geburt, bis: addDays(geburt, FEHLGEBURT_WOCHEN[fehlgeburt] * 7) } : null;
  const tag = geburt ?? termin;
  if (!tag) return null;
  const danach = verlaengert ? NACH_DER_GEBURT.verlaengert : NACH_DER_GEBURT.normal;
  const frueher = termin && tag < termin ? Math.min(tageBis(tag, termin), VOR_DER_GEBURT) : 0;
  return { von: [addDays(termin ?? tag, -VOR_DER_GEBURT), tag].sort()[0]!, bis: addDays(tag, danach + frueher) };
}

/** Mutterschaftsgeld der Krankenkasse je Kalendertag, höchstens (§ 24i Abs. 2 Satz 2 SGB V); so viel zieht § 20 MuSchG immer ab */
export const MUTTERSCHAFTSGELD_JE_TAG: Cents = 13_00;

/** Einer der drei abgerechneten Monate vor der Schutzfrist */
export interface Nettomonat {
  /** Laufendes beitragspflichtiges Entgelt und was davon nach den gesetzlichen Abzügen bleibt, ohne Einmalzahlungen (§ 21 Abs. 2 MuSchG) */
  brutto: Cents;
  netto: Cents;
  /** Bezahlte Stunden mit Überstunden in Hundertsteln, nur beim Stundenlohn */
  stunden?: number;
  /** Davon bezahlte Überstunden */
  ueberstunden?: number;
  /** Kalendertage mit Lohn, wenn er von Monat zu Monat schwankt; beim festen Monatslohn zählt jeder Monat 30 Tage */
  tage?: number;
}

/** 13 Wochen in drei Monaten */
const WOCHEN = { zaehler: 13, nenner: 3 };

/**
 * Netto je Kalendertag nach dem Gemeinsamen Rundschreiben zu den Leistungen bei Schwangerschaft und Mutterschaft vom 6./7.12.2017 in
 * der Fassung vom 2.12.2026, 9.2.4.7: fester Monatslohn durch 30 Tage je Monat, auch mit Provision oder Überstunden daneben (Formel 1),
 * schwankender durch die Kalendertage (Formel 2), Stundenlohn aus dem Netto je Stunde und den Stunden der Woche mit den
 * durchschnittlichen Überstunden (Formeln 3 und 5)
 */
export function nettoJeTag(monate: readonly Nettomonat[], wochenstunden: number | null): Cents | null {
  if (monate.length === 0) return null;
  const summe = (f: (m: Nettomonat) => number) => monate.reduce((s, m) => s + f(m), 0);
  const netto = summe((m) => m.netto);
  if (wochenstunden === null) return Math.round(netto / summe((m) => m.tage ?? 30));
  const stunden = summe((m) => m.stunden ?? 0);
  const ueberstunden = Math.round((summe((m) => m.ueberstunden ?? 0) * WOCHEN.nenner) / (WOCHEN.zaehler * monate.length));
  return stunden === 0 ? null : Math.round((netto * (wochenstunden + ueberstunden)) / (stunden * 7));
}

/** Zuschuss je Kalendertag; bei weiteren Arbeitgebern der Anteil nach dem Verhältnis der Nettolöhne (§ 20 Abs. 2 MuSchG) */
export const zuschussJeTag = (netto: Cents, weitere: Cents = 0): Cents =>
  netto === 0 ? 0 : Math.max(Math.round(((netto + weitere - MUTTERSCHAFTSGELD_JE_TAG) * netto) / (netto + weitere)), 0);

/** Kalendertage der Zeit im Monat, bis höchstens zum Austritt */
export function tageImMonat(zeit: { von: string; bis: string | null }, monat: { erster: string; letzter: string }, austritt: string | null): number {
  const enden = [monat.letzter, zeit.bis, austritt].filter((t) => t !== null);
  return tageVon(spaeter(zeit.von, monat.erster), enden.sort()[0]!).length;
}
