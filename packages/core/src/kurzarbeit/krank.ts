import type { KurzarbeitMonat } from "./betrag.ts";

/** Stunden eines Monats laut Arbeitszeit in Hundertsteln: krank mit Lohnfortzahlung und die immer voll bezahlten (Feiertag, Urlaub, bezahlt frei) */
export interface Krankenstunden {
  krank: number;
  voll: number;
}

/**
 * Ausgefallene Stunden an kranken Tagen. Für sie gibt es keine Lohnfortzahlung, denn die verkürzte Arbeitszeit gilt als die regelmäßige
 * (§ 4 Abs. 3 EFZG, https://www.gesetze-im-internet.de/entgfg/__4.html). Eingetragen sind sie nur, wenn jemand schon vor der
 * Kurzarbeit krank war; sonst verteilt sich der Ausfall gleichmäßig auf die Stunden, die ausfallen können.
 */
export function ausfallInKrankheit(k: Pick<KurzarbeitMonat, "ausfall" | "krank" | "sollStunden">, s: Krankenstunden): number {
  const anteilig = Math.round((s.krank * k.ausfall) / Math.max(k.sollStunden - s.voll, 1));
  return Math.min(k.krank > 0 ? k.krank : anteilig, s.krank);
}
