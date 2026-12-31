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

export function ausfallstunden(e: {
  jahr: number;
  monat: number;
  eintritt: string;
  austritt: string | null;
  arbeitszeit: readonly number[];
  feiertage: ReadonlyMap<string, string>;
  abwesenheiten: readonly Abwesenheit[];
  fortzahlung: readonly Fortzahlung[];
}): Ausfallstunden {
  const { erster, letzter } = monatsgrenzen(e.jahr, e.monat);
  const zeilen = tageVon(spaeter(e.eintritt, erster), e.austritt && e.austritt < letzter ? e.austritt : letzter)
    .map((tag) => ({ tag, stunden: e.arbeitszeit[wochentagAbMontag(tag)] ?? 0 }))
    .filter(({ stunden }) => stunden > 0)
    .flatMap(({ tag, stunden }): [AusfallArt, number][] => {
      const abwesend = e.abwesenheiten.filter((a) => anteil(a, tag) > 0 && ohneArbeit(a).some((zeit) => anTag(zeit, tag)));
      const unbezahlt = abwesend.some((a) => !(a.art in LOHNART) || e.fortzahlung.some((f) => f.id === a.id && f.ohneLohn.some((zeit) => ohneLohn(zeit, tag))));
      if (unbezahlt) return [];
      if (e.feiertage.has(tag)) return [["feiertagslohn", stunden]];
      // Krankheit geht vor Urlaub, ein Tag zählt höchstens einmal
      const zuerst = abwesend.find((a) => a.art === "krank") ?? abwesend[0];
      return zuerst ? [[LOHNART[zuerst.art as keyof typeof LOHNART], stunden * anteil(zuerst, tag)]] : [];
    });
  const arten = [...new Set(zeilen.map(([art]) => art))];
  return Object.fromEntries(arten.map((art) => [art, Math.round(zeilen.filter(([a]) => a === art).reduce((s, [, h]) => s + h, 0))]));
}

/** Zeiten ohne Lohn aus einer Abwesenheit; `sechsWochen` gilt nicht für Gesellschafter-Geschäftsführer */
export function zeitenOhneLohn(a: Abwesenheit, fortzahlung: Fortzahlung | undefined, sechsWochen: boolean) {
  const { lohn } = ABWESENHEITSARTEN[a.art];
  if (lohn === "weiter") return [];
  if (lohn !== "sechs-wochen") return ohneArbeit(a).map((zeit) => ({ art: lohn, ...zeit }));
  return sechsWochen && fortzahlung ? fortzahlung.ohneLohn.map(({ von, bis }) => ({ art: "leistung" as const, von, bis })) : [];
}
