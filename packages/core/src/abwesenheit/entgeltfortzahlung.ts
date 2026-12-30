import { addDays } from "../holidays.ts";
import { plusMonate, spaeter, tageVon } from "./tage.ts";

/*
 * Entgeltfortzahlung im Krankheitsfall (§ 3 EFZG, https://www.gesetze-im-internet.de/entgfg/__3.html): sechs Wochen je
 * Krankheit, erst nach vier Wochen Beschäftigung. Dieselbe Krankheit zählt zusammen, bis sechs Monate ohne sie oder zwölf Monate
 * seit ihrem ersten Beginn vergangen sind (Abs. 1 Satz 2). Kommt während einer Krankheit eine andere dazu, bleibt es für diese
 * Zeit am Stück bei einmal sechs Wochen (Einheit des Verhinderungsfalls, BAG 5 AZR 505/18); danach zählt jede wieder für sich. Tage in der Wartezeit verbrauchen den Anspruch nicht (BAG 5
 * AZR 476/98).
 */

export const FORTZAHLUNG_TAGE = 42;
const WARTEZEIT_TAGE = 28;
const EWIG_HER = "0001-01-01";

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

/** Eine Krankheit über alle ihre Zeiträume */
interface Stand {
  /** Beginn der ersten Arbeitsunfähigkeit, ab dem die zwölf Monate laufen */
  start: string;
  /** Tage mit Lohn */
  verbraucht: number;
  /** Letzter Tag der Arbeitsunfähigkeit; null, solange sie dauert */
  ende: string | null;
}

/** Tage am Stück, an denen die Person krank ist, gleich woran: Dafür gibt es zusammen nur einmal sechs Wochen */
type Block = Omit<Stand, "start">;

/** Die erste Krankheit der Kette, zu der diese gehört */
const wurzel = (k: Krankheit, alle: readonly Krankheit[]): string => {
  const davor = alle.find((x) => x.id === k.folgtAuf && x.von < k.von);
  return davor ? wurzel(davor, alle) : k.id;
};

function erneut(k: Krankheit, stand: Stand): Fortzahlung["neu"] {
  // Ohne Unterbrechung entsteht kein neuer Anspruch, auch nach zwölf Monaten nicht
  if (stand.ende === null || k.von <= addDays(stand.ende, 1)) return null;
  if (k.von >= plusMonate(addDays(stand.ende, 1), 6)) return "sechs-monate";
  return k.von >= plusMonate(stand.start, 12) ? "zwoelf-monate" : null;
}

function rechne(k: Krankheit, vorher: Stand | undefined, block: Block, eintritt: string): { zeile: Fortzahlung; verbraucht: number; neu: boolean } {
  const neu = vorher ? erneut(k, vorher) : null;
  const verbraucht = Math.max(vorher && !neu ? vorher.verbraucht : 0, block.verbraucht);
  const leer: Fortzahlung = { id: k.id, vorher: verbraucht, lohnBis: null, ohneLohn: [], neu };
  const fertig = (zeile: Fortzahlung, tage: number) => ({ zeile, verbraucht: tage, neu: !vorher || neu !== null });
  // Was sich mit einer früheren Krankheit überschneidet, ist dort schon gezählt
  const von = block.ende === null ? null : spaeter(k.von, addDays(block.ende, 1));
  if (von === null || (k.bis !== null && k.bis < von)) return fertig(leer, 0);
  const ab = spaeter(von, addDays(eintritt, WARTEZEIT_TAGE));
  const wartezeit = ab > von ? [{ von, bis: k.bis !== null && k.bis < ab ? k.bis : addDays(ab, -1), grund: "wartezeit" as const }] : [];
  if (k.bis !== null && k.bis < ab) return fertig({ ...leer, ohneLohn: wartezeit }, 0);
  const rest = FORTZAHLUNG_TAGE - verbraucht;
  const lohnBis = rest > 0 ? addDays(ab, rest - 1) : null;
  const reicht = lohnBis !== null && k.bis !== null && k.bis <= lohnBis;
  const ohneLohn = [...wartezeit, ...(reicht ? [] : [{ von: lohnBis ? addDays(lohnBis, 1) : ab, bis: k.bis, grund: "sechs-wochen" as const }])];
  return fertig({ ...leer, lohnBis, ohneLohn }, reicht ? tageVon(ab, k.bis!).length : rest);
}

const spaetestes = (a: string | null, b: string | null): string | null => (a === null || b === null ? null : spaeter(a, b));

/** Für jede Krankheit, bis wann die Firma den Lohn weiterzahlt und welche Tage ohne Lohn sind */
export function entgeltfortzahlung(krankheiten: readonly Krankheit[], eintritt: string): Fortzahlung[] {
  const sortiert = krankheiten.toSorted((a, b) => a.von.localeCompare(b.von));
  const staende = new Map<string, Stand>();
  const block: Block = { verbraucht: 0, ende: EWIG_HER };
  return sortiert.map((k) => {
    if (block.ende !== null && k.von > addDays(block.ende, 1)) Object.assign(block, { verbraucht: 0, ende: addDays(k.von, -1) });
    const id = wurzel(k, sortiert);
    const vorher = staende.get(id);
    const r = rechne(k, vorher, block, eintritt);
    const anfang = r.neu ? { start: k.von, verbraucht: 0 } : vorher!;
    staende.set(id, { start: anfang.start, verbraucht: anfang.verbraucht + r.verbraucht, ende: r.neu ? k.bis : spaetestes(vorher!.ende, k.bis) });
    Object.assign(block, { verbraucht: block.verbraucht + r.verbraucht, ende: spaetestes(block.ende, k.bis) });
    return r.zeile;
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
