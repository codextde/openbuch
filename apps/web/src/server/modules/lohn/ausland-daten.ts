import {
  addDays,
  type Bundesland,
  datumText,
  FR_LAENDER,
  freigestellt,
  kalenderjahr,
  type LohnAusland,
  monatsgrenzen,
  monatsname,
  nichtrueckkehrGrenze,
} from "@haben/core";
import { asc, inArray } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { lohnAusland } from "../../db/openbuch/lohn-ausland.ts";

/* Wohnsitz im Ausland und Bescheinigungen, wie sie in einem Monat gelten (docs/lohn-ausland.md) */

export type AuslandZeile = typeof lohnAusland.$inferSelect;
interface Dauer {
  eintritt: string;
  austritt: string | null;
}

/** Tage ohne Rückkehr, ab denen jemand kein Grenzgänger aus der Schweiz mehr ist, für das Jahr der Bescheinigung */
export const grenzeSchweiz = (z: Pick<AuslandZeile, "von" | "tageJeWoche">, dauer: Dauer): number =>
  nichtrueckkehrGrenze({ jahr: kalenderjahr(z.von), eintritt: dauer.eintritt, austritt: dauer.austritt, tageJeWoche: z.tageJeWoche, betriebTageJeWoche: 5 });

/** Deckt die Reihe der Bescheinigungen den Zeitraum ohne Lücke? */
const deckt = (zeilen: readonly AuslandZeile[], von: string, bis: string): boolean =>
  zeilen.reduce((offen, z) => (z.von <= offen && (z.bis === null || z.bis >= offen) ? (z.bis === null ? "9999-12-31" : addDays(z.bis, 1)) : offen), von) > bis;

/** Was im Monat für die Lohnsteuer gilt; null ohne Bezug zum Ausland */
export function auslandImMonat(zeilen: readonly AuslandZeile[], e: Dauer, jahr: number, monat: number, land: Bundesland | null): LohnAusland | null {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  const von = [e.eintritt, erster].sort()[1]!;
  const bis = e.austritt !== null && e.austritt < letzter && e.austritt >= erster ? e.austritt : letzter;
  const imMonat = zeilen.filter((z) => z.von <= bis && (z.bis === null || z.bis >= von));
  const z = imMonat.at(-1);
  if (!z) return null;
  if (z.art === "wohnsitz" && imMonat.length === 1) return { art: "wohnsitz", staat: z.staat };
  if (imMonat.some((x) => x.art !== z.art || x.staat !== z.staat) || !deckt(imMonat, von, bis)) {
    return {
      art: z.art,
      staat: z.staat,
      nichtRechenbar: `Im ${monatsname(jahr, monat)} gilt die Bescheinigung zum Ausland nur für einen Teil (${imMonat
        .map((x) => `${datumText(x.von)} bis ${x.bis ? datumText(x.bis) : "offen"}`)
        .join(", ")}). Einen Monat mit zweierlei Lohnsteuer rechnet OpenBuch nicht. Lass ihn extern abrechnen.`,
    };
  }
  if (z.art === "schweiz") {
    // Zu viele Tage ohne Rückkehr: kein Grenzgänger, die Lohnsteuer gilt ohne Grenze (Einführungsschreiben vom 19.9.1994, Rz 26 und 32)
    if (z.nichtrueckkehrtage > grenzeSchweiz(z, e)) return { art: "wohnsitz", staat: z.staat };
    return { art: "schweiz", staat: z.staat, grenzgaenger: true };
  }
  const fr = z.art === "dba" && z.grenzgaenger && z.staat === "FR" && land !== null && land in FR_LAENDER ? FR_LAENDER[land as keyof typeof FR_LAENDER] : null;
  return { art: z.art, staat: z.staat, ...(z.grenzgaenger ? { grenzgaenger: true } : {}), ...(fr ? { fr } : {}) };
}

export async function auslandZeilen(q: Db | Tx, ids: readonly string[]): Promise<AuslandZeile[]> {
  if (ids.length === 0) return [];
  return q
    .select()
    .from(lohnAusland)
    .where(inArray(lohnAusland.employeeId, [...ids]))
    .orderBy(asc(lohnAusland.von));
}

/** Einmal gelesen für beliebig viele Monate */
export async function ladeAusland(q: Db | Tx, ids: readonly string[]) {
  const zeilen = await auslandZeilen(q, ids);
  const [firma] = zeilen.length > 0 ? await q.select({ land: schema.company.bundesland }).from(schema.company) : [];
  return (e: Dauer & { id: string }, jahr: number, monat: number): LohnAusland | null => {
    const eigene = zeilen.filter((z) => z.employeeId === e.id);
    return eigene.length === 0 ? null : auslandImMonat(eigene, e, jahr, monat, (firma?.land ?? null) as Bundesland | null);
  };
}

/**
 * Monate des Jahres nach diesem mit freigestelltem Lohn; er gehört nicht zum voraussichtlichen Jahresarbeitslohn (§ 39b Abs. 3 EStG).
 * Es zählt, was im Monat der Abrechnung schon eingetragen war: Geht später jemand ins Ausland, war sie trotzdem richtig.
 */
export async function spaeterFreigestellt(q: Db | Tx, e: Dauer & { id: string }, jahr: number, monat: number): Promise<number> {
  const { letzter } = monatsgrenzen(jahr, monat);
  const bekannt = (await auslandZeilen(q, [e.id])).filter((z) => z.createdAt.toISOString().slice(0, 10) <= letzter);
  const spaeter = bekannt.length === 0 ? [] : Array.from({ length: 12 - monat }, (_, i) => auslandImMonat(bekannt, e, jahr, monat + 1 + i, null));
  return spaeter.filter((ausland) => ausland !== null && freigestellt({ ausland })).length;
}
