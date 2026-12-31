import type { Abwesenheit, Ausfalltag } from "../abwesenheit/index.ts";
import { addDays } from "../holidays.ts";
import type { Cents } from "../money.ts";

/*
 * Wer regelmäßig nachts, sonntags oder an Feiertagen arbeitet, verliert die Zuschläge nicht, wenn die Arbeit ausfällt: im Urlaub zählt der
 * Durchschnitt der letzten 13 Wochen (§ 11 BUrlG), bei Krankheit und am Feiertag der Lohn, den es ohne den Ausfall gegeben hätte (§ 4 und
 * § 2 EFZG), im Beschäftigungsverbot der Durchschnitt der drei Monate vor der Schwangerschaft (§ 18 MuSchG). OpenBuch nimmt für alle den
 * Durchschnitt je geleisteter Stunde aus drei Kalendermonaten.
 *
 * Steuerfrei sind Zuschläge nur für tatsächlich geleistete Arbeit (§ 3b Abs. 1 EStG): Was fortgezahlt wird, ist steuer- und beitragspflichtig.
 */

export const ZUSCHLAG_FORTZAHLUNG = {
  zuschlag_urlaub: "Urlaub",
  zuschlag_krank: "Krankheit",
  zuschlag_feiertag: "Feiertag",
  zuschlag_verbot: "Beschäftigungsverbot",
} as const;
export type ZuschlagFortzahlung = keyof typeof ZUSCHLAG_FORTZAHLUNG;
export const istZuschlagFortzahlung = (key: string | undefined): key is ZuschlagFortzahlung => key !== undefined && Object.hasOwn(ZUSCHLAG_FORTZAHLUNG, key);

const NACH_ABWESENHEIT: Partial<Record<Abwesenheit["art"], ZuschlagFortzahlung>> = {
  urlaub: "zuschlag_urlaub",
  krank: "zuschlag_krank",
  beschaeftigungsverbot: "zuschlag_verbot",
};

/** Welche Fortzahlung zu einem Tag ohne Arbeit gehört; null bei unbezahlten Tagen und bezahlter Freistellung */
export const zuschlagArt = (t: Ausfalltag): ZuschlagFortzahlung | null =>
  t.art === null ? null : t.art === "feiertagslohn" ? "zuschlag_feiertag" : ((t.abwesenheit && NACH_ABWESENHEIT[t.abwesenheit.art]) ?? null);

/** Die Schwangerschaft beginnt 280 Tage vor dem voraussichtlichen Geburtstermin (BAG vom 24.11.2022, 2 AZR 11/22) */
const SCHWANGERSCHAFT_TAGE = 280;

/** Tag, vor dem die drei Monate liegen; null, solange der Geburtstermin fehlt */
export function zuschlagBezugVor(art: ZuschlagFortzahlung, monatserster: string, a: Pick<Abwesenheit, "von" | "angaben"> | null): string | null {
  if (art === "zuschlag_verbot") return a?.angaben?.termin ? addDays(a.angaben.termin, -SCHWANGERSCHAFT_TAGE) : null;
  return art === "zuschlag_feiertag" || !a ? monatserster : a.von;
}

/** Die drei Kalendermonate vor dem Tag, der jüngste zuerst, als Jahr x 12 + Monat - 1 */
export const zuschlagMonate = (beginn: string): [number, number, number] => {
  const n = Number(beginn.slice(0, 4)) * 12 + Number(beginn.slice(5, 7)) - 1;
  return [n - 1, n - 2, n - 3];
};

export interface ZuschlagMonat {
  /** Zuschläge des Monats nach § 3b EStG, auch der steuerpflichtige Teil */
  zuschlaege: Cents;
  /** Geleistete Hundertstelstunden */
  stunden: number;
  /** Grundlohn je Stunde in dem Monat; null, wenn er sich nicht rechnen lässt */
  grundlohn: Cents | null;
}

export interface ZuschlagDurchschnitt {
  zuschlaege: Cents;
  stunden: number;
  /** Cent je Stunde, ungerundet */
  jeStunde: number;
  /** Mit einem höheren oder niedrigeren Lohn seitdem umgerechnet */
  angepasst: boolean;
}

/**
 * Zuschläge je geleisteter Stunde. Eine dauerhafte Lohnänderung seitdem zählt mit: im Urlaub nur eine Erhöhung (§ 11 Abs. 1 Satz 2 BUrlG),
 * sonst jede (§ 21 Abs. 4 MuSchG und der Lohnausfall nach dem EFZG). Fehlzeiten zählen nicht, weil durch geleistete Stunden geteilt wird.
 */
export function zuschlagDurchschnitt(art: ZuschlagFortzahlung, monate: readonly ZuschlagMonat[], grundlohn: Cents | null): ZuschlagDurchschnitt | null {
  const mitArbeit = monate.filter((m) => m.stunden > 0);
  const stunden = mitArbeit.reduce((s, m) => s + m.stunden, 0);
  if (stunden === 0) return null;
  const faktor = (m: ZuschlagMonat) => {
    const f = grundlohn && m.grundlohn ? grundlohn / m.grundlohn : 1;
    return art === "zuschlag_urlaub" ? Math.max(f, 1) : f;
  };
  return {
    zuschlaege: mitArbeit.reduce((s, m) => s + m.zuschlaege, 0),
    stunden,
    jeStunde: (mitArbeit.reduce((s, m) => s + m.zuschlaege * faktor(m), 0) * 100) / stunden,
    angepasst: mitArbeit.some((m) => m.zuschlaege > 0 && faktor(m) !== 1),
  };
}

export const zuschlagBetrag = (stunden: number, d: ZuschlagDurchschnitt): Cents => Math.round((stunden * d.jeStunde) / 100);

/**
 * Fortgezahlte Zuschläge einer Abwesenheit in einem Monat, für die Erstattung der Krankenkasse: der Teil jeder Zeile, der auf ihre Stunden
 * entfällt, mit Feiertagen in der Krankheit (§ 4 Abs. 2 EFZG)
 */
export function zuschlaegeDerAbwesenheit(
  bestandteile: readonly { lohnart?: string; betrag: Cents }[],
  tage: readonly Ausfalltag[],
  abwesenheitId: string,
): Cents {
  return (Object.keys(ZUSCHLAG_FORTZAHLUNG) as ZuschlagFortzahlung[]).reduce((s, art) => {
    const betrag = bestandteile.reduce((n, b) => (b.lohnart === art ? n + b.betrag : n), 0);
    const zeilen = betrag === 0 ? [] : tage.filter((t) => zuschlagArt(t) === art);
    const stunden = (liste: readonly Ausfalltag[]) => liste.reduce((n, t) => n + t.stunden, 0);
    const alle = stunden(zeilen);
    return alle === 0 ? s : s + Math.round((betrag * stunden(zeilen.filter((t) => t.abwesenheit?.id === abwesenheitId))) / alle);
  }, 0);
}
