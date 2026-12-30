import { addDays } from "../holidays.ts";
import { plusMonate, spaeter, tageVon } from "./tage.ts";

/*
 * Entgeltfortzahlung im Krankheitsfall (§ 3 EFZG, https://www.gesetze-im-internet.de/entgfg/__3.html): sechs Wochen je
 * Krankheit, erst nach vier Wochen Beschäftigung. Dieselbe Krankheit zählt zusammen, bis sechs Monate ohne sie oder zwölf Monate
 * seit ihrem ersten Beginn vergangen sind (Abs. 1 Satz 2). Kommt während einer Krankheit eine andere dazu, bleibt es bei einmal
 * sechs Wochen (Einheit des Verhinderungsfalls, BAG 5 AZR 505/18). Tage in der Wartezeit verbrauchen den Anspruch nicht (BAG 5
 * AZR 476/98).
 */

export const FORTZAHLUNG_TAGE = 42;
const WARTEZEIT_TAGE = 28;

export interface Krankheit {
  id: string;
  von: string;
  bis: string | null;
  folgtAuf: string | null;
}

export interface Fortzahlung {
  id: string;
  /** Tage der sechs Wochen, die vor diesem Zeitraum schon verbraucht waren */
  vorher: number;
  /** Letzter Tag mit Anspruch auf Lohn, auch wenn er hinter dem Ende liegt; null ohne Anspruch */
  lohnBis: string | null;
  ohneLohn: { von: string; bis: string | null; grund: "wartezeit" | "sechs-wochen" }[];
  /** Warum die sechs Wochen neu zählen, obwohl es dieselbe Krankheit ist */
  neu: "sechs-monate" | "zwoelf-monate" | null;
}

interface Stand {
  /** Beginn der ersten Arbeitsunfähigkeit, ab dem die zwölf Monate laufen */
  start: string;
  verbraucht: number;
  /** Letzter Tag der Arbeitsunfähigkeit; null, solange sie dauert */
  ende: string | null;
}

/** Jede Krankheit mit dem Fall, zu dem sie zählt: dem ersten Glied ihrer Kette oder der Krankheit, in deren Dauer sie begann */
function faelle(sortiert: readonly Krankheit[]): Map<string, string> {
  const fall = new Map<string, string>();
  for (const [i, k] of sortiert.entries()) {
    const laufend = sortiert.slice(0, i).findLast((x) => x.bis === null || k.von <= addDays(x.bis, 1));
    fall.set(k.id, (k.folgtAuf && fall.get(k.folgtAuf)) || (laufend && fall.get(laufend.id)) || k.id);
  }
  return fall;
}

function erneut(k: Krankheit, stand: Stand): Fortzahlung["neu"] {
  // Ohne Unterbrechung entsteht kein neuer Anspruch, auch nach zwölf Monaten nicht
  if (stand.ende === null || k.von <= addDays(stand.ende, 1)) return null;
  if (k.von >= plusMonate(addDays(stand.ende, 1), 6)) return "sechs-monate";
  return k.von >= plusMonate(stand.start, 12) ? "zwoelf-monate" : null;
}

function rechne(k: Krankheit, vorher: Stand | undefined, eintritt: string): { zeile: Fortzahlung; stand: Stand } {
  const neu = vorher ? erneut(k, vorher) : null;
  const stand: Stand = vorher && !neu ? vorher : { start: k.von, verbraucht: 0, ende: addDays(k.von, -1) };
  // Was sich mit der vorigen Krankheit überschneidet, ist dort schon gezählt
  const von = stand.ende === null ? null : spaeter(k.von, addDays(stand.ende, 1));
  const leer: Fortzahlung = { id: k.id, vorher: stand.verbraucht, lohnBis: null, ohneLohn: [], neu };
  if (von === null || (k.bis !== null && k.bis < von)) return { zeile: leer, stand };
  const ab = spaeter(von, addDays(eintritt, WARTEZEIT_TAGE));
  const wartezeit = ab > von ? [{ von, bis: k.bis !== null && k.bis < ab ? k.bis : addDays(ab, -1), grund: "wartezeit" as const }] : [];
  if (k.bis !== null && k.bis < ab) return { zeile: { ...leer, ohneLohn: wartezeit }, stand: { ...stand, ende: k.bis } };
  const rest = FORTZAHLUNG_TAGE - stand.verbraucht;
  const lohnBis = rest > 0 ? addDays(ab, rest - 1) : null;
  const reicht = lohnBis !== null && k.bis !== null && k.bis <= lohnBis;
  return {
    zeile: {
      ...leer,
      lohnBis,
      ohneLohn: [...wartezeit, ...(reicht ? [] : [{ von: lohnBis ? addDays(lohnBis, 1) : ab, bis: k.bis, grund: "sechs-wochen" as const }])],
    },
    stand: { start: stand.start, ende: k.bis, verbraucht: reicht ? stand.verbraucht + tageVon(ab, k.bis!).length : FORTZAHLUNG_TAGE },
  };
}

/** Für jede Krankheit, bis wann die Firma den Lohn weiterzahlt und welche Tage ohne Lohn sind */
export function entgeltfortzahlung(krankheiten: readonly Krankheit[], eintritt: string): Fortzahlung[] {
  const sortiert = krankheiten.toSorted((a, b) => a.von.localeCompare(b.von));
  const fall = faelle(sortiert);
  const staende = new Map<string, Stand>();
  return sortiert.map((k) => {
    const { zeile, stand } = rechne(k, staende.get(fall.get(k.id)!), eintritt);
    staende.set(fall.get(k.id)!, stand);
    return zeile;
  });
}

/** Zeiten bis zum letzten Tag der Beschäftigung; was danach begänne, fällt weg */
export const zeitenBis = <Z extends { von: string; bis: string | null }>(zeiten: readonly Z[], austritt: string | null): Z[] =>
  austritt === null ? [...zeiten] : zeiten.filter((z) => z.von <= austritt).map((z) => (z.bis === null || z.bis > austritt ? { ...z, bis: austritt } : z));

/** Mit der Beschäftigung endet auch die Lohnfortzahlung; anders nur, wenn der Arbeitgeber wegen der Krankheit kündigt (§ 8 EFZG) */
export const fortzahlungBis = (f: Fortzahlung, austritt: string | null): Fortzahlung => ({
  ...f,
  lohnBis: austritt !== null && f.lohnBis !== null && f.lohnBis > austritt ? austritt : f.lohnBis,
  ohneLohn: zeitenBis(f.ohneLohn, austritt),
});
