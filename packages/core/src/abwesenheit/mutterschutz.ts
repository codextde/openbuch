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
  /** Bezahlte Stunden in Hundertsteln, nur beim Stundenlohn */
  stunden?: number;
}

/**
 * Netto je Kalendertag: beim festen Monatslohn durch 30 Tage je Monat, beim Stundenlohn aus dem Netto je Stunde und den Stunden
 * der Woche (Berechnungsschema der Krankenkassen, § 24i Abs. 2 SGB V)
 */
export function nettoJeTag(monate: readonly Nettomonat[], wochenstunden: number | null): Cents | null {
  const netto = monate.reduce((s, m) => s + m.netto, 0);
  if (monate.length === 0) return null;
  if (wochenstunden === null) return Math.round(netto / (30 * monate.length));
  const stunden = monate.reduce((s, m) => s + (m.stunden ?? 0), 0);
  return stunden === 0 ? null : Math.round((netto * wochenstunden) / (stunden * 7));
}

/** Zuschuss je Kalendertag; bei weiteren Arbeitgebern der Anteil nach dem Verhältnis der Nettolöhne (§ 20 Abs. 2 MuSchG) */
export const zuschussJeTag = (netto: Cents, weitere: Cents = 0): Cents =>
  netto === 0 ? 0 : Math.max(Math.round(((netto + weitere - MUTTERSCHAFTSGELD_JE_TAG) * netto) / (netto + weitere)), 0);

/** Kalendertage der Zeit im Monat, bis höchstens zum Austritt */
export function tageImMonat(zeit: { von: string; bis: string | null }, monat: { erster: string; letzter: string }, austritt: string | null): number {
  const enden = [monat.letzter, zeit.bis, austritt].filter((t) => t !== null);
  return tageVon(spaeter(zeit.von, monat.erster), enden.sort()[0]!).length;
}
