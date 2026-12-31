import { monatsgrenzen } from "../lohnabrechnung/index.ts";
import type { LohnartKey } from "../lohnarten.ts";
import { ABWESENHEITSARTEN, type Abwesenheit, anTag, anteil, ohneArbeit } from "./arten.ts";
import type { Fortzahlung } from "./entgeltfortzahlung.ts";
import { spaeter, tageVon, wochentagAbMontag } from "./tage.ts";

/*
 * Bezahlte Stunden ohne Arbeit für Beschäftigte mit Stundenlohn: Feiertage (§ 2 EFZG), Krankheit bis zum Ende der sechs Wochen
 * (§ 4 EFZG), Urlaub (§ 11 BUrlG) und bezahlt frei, aus der Arbeitszeit je Wochentag. Fällt ein Feiertag in die Krankheit, ist
 * es ein Feiertag (§ 4 Abs. 2 EFZG).
 */

export type AusfallArt = Extract<LohnartKey, "feiertagslohn" | "urlaubslohn" | "krankenlohn" | "freistellung">;

/** Hundertstelstunden je Lohnart */
export type Ausfallstunden = Partial<Record<AusfallArt, number>>;

const LOHNART = { urlaub: "urlaubslohn", krank: "krankenlohn", sonderurlaub: "freistellung", beschaeftigungsverbot: "freistellung" } as const;
const ohneLohn = (f: { von: string; bis: string | null }, tag: string) => f.von <= tag && (f.bis === null || tag <= f.bis);

export interface AusfallEingabe {
  jahr: number;
  monat: number;
  eintritt: string;
  austritt: string | null;
  arbeitszeit: readonly number[];
  feiertage: ReadonlyMap<string, string>;
  abwesenheiten: readonly Abwesenheit[];
  fortzahlung: readonly Fortzahlung[];
}

/** Ein Arbeitstag ohne Arbeit; `art` null, wenn er nicht bezahlt wird, `abwesenheit` null am Feiertag, an dem sonst nichts war */
export interface Ausfalltag {
  tag: string;
  art: AusfallArt | null;
  /** Hundertstelstunden, die ausfallen */
  stunden: number;
  abwesenheit: Abwesenheit | null;
}

/** Vereinbarte Stunden des Monats und die Tage, an denen davon etwas ausfällt */
export function ausfalltage(e: AusfallEingabe): { vereinbart: number; tage: Ausfalltag[] } {
  const { erster, letzter } = monatsgrenzen(e.jahr, e.monat);
  const arbeitstage = tageVon(spaeter(e.eintritt, erster), e.austritt && e.austritt < letzter ? e.austritt : letzter)
    .map((tag) => ({ tag, stunden: e.arbeitszeit[wochentagAbMontag(tag)] ?? 0 }))
    .filter(({ stunden }) => stunden > 0);
  const tage = arbeitstage.flatMap(({ tag, stunden }): Ausfalltag[] => {
    const abwesend = e.abwesenheiten.filter((a) => anteil(a, tag) > 0 && ohneArbeit(a).some((zeit) => anTag(zeit, tag)));
    const unbezahlt = abwesend.find((a) => !(a.art in LOHNART) || e.fortzahlung.some((f) => f.id === a.id && f.ohneLohn.some((zeit) => ohneLohn(zeit, tag))));
    if (unbezahlt) return [{ tag, art: null, stunden: stunden * anteil(unbezahlt, tag), abwesenheit: unbezahlt }];
    // Krankheit geht vor Urlaub, ein Tag zählt höchstens einmal
    const zuerst = abwesend.find((a) => a.art === "krank") ?? abwesend[0] ?? null;
    if (e.feiertage.has(tag)) return [{ tag, art: "feiertagslohn", stunden, abwesenheit: zuerst }];
    return zuerst ? [{ tag, art: LOHNART[zuerst.art as keyof typeof LOHNART], stunden: stunden * anteil(zuerst, tag), abwesenheit: zuerst }] : [];
  });
  return { vereinbart: arbeitstage.reduce((s, { stunden }) => s + stunden, 0), tage };
}

export function ausfallstunden(e: AusfallEingabe): Ausfallstunden {
  const { tage } = ausfalltage(e);
  const arten = [...new Set(tage.flatMap(({ art }) => (art === null ? [] : [art])))];
  return Object.fromEntries(arten.map((art) => [art, Math.round(tage.filter((t) => t.art === art).reduce((s, t) => s + t.stunden, 0))]));
}

/** Zeiten ohne Lohn aus einer Abwesenheit; `sechsWochen` gilt nicht für Gesellschafter-Geschäftsführer */
export function zeitenOhneLohn(a: Abwesenheit, fortzahlung: Fortzahlung | undefined, sechsWochen: boolean) {
  const { lohn } = ABWESENHEITSARTEN[a.art];
  if (lohn === "weiter") return [];
  if (lohn !== "sechs-wochen") return ohneArbeit(a).map((zeit) => ({ art: lohn, ...zeit }));
  return sechsWochen && fortzahlung ? fortzahlung.ohneLohn.map(({ von, bis }) => ({ art: "leistung" as const, von, bis })) : [];
}
