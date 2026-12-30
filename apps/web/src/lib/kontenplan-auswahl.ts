import { z } from "zod/mini";
import type { KontenplanZeile } from "../server/modules/jahreserklaerung/index.ts";
import { suchform, suchformNadel } from "./volltext.ts";

/* Auswahl des Kontenplans in der Adresse, für die Seite und den Export (/api/kontenplan/<format>) gleich */

export const KONTENPLAN_FILTER = ["bebucht", "eigene"] as const;
export const KONTENPLAN_ARTEN = { ertrag: "Erträge", aufwand: "Aufwand", bestand: "Bestand" } as const;
export type KontenplanArt = keyof typeof KONTENPLAN_ARTEN;

export const kontenplanSuche = z.object({
  /** Der Router liest `?suche=4920` als Zahl */
  suche: z.optional(z.pipe(z.pipe(z.union([z.string(), z.number()]), z.transform(String)), z.string().check(z.maxLength(100)))),
  nur: z.optional(z.enum(KONTENPLAN_FILTER)),
  art: z.optional(z.enum(Object.keys(KONTENPLAN_ARTEN) as [KontenplanArt, ...KontenplanArt[]])),
});
export type KontenplanSuche = z.infer<typeof kontenplanSuche>;

/** Nummer am Anfang, sonst Name, Zweck, Kategorie oder Zeile der Gewinnermittlung */
export function kontenplanTreffer<Z extends KontenplanZeile>(zeilen: readonly Z[], { suche, nur, art }: KontenplanSuche): Z[] {
  const text = suche?.trim().toLowerCase() ?? "";
  const nadel = suchformNadel(text);
  const enthaelt = (wert: string | null) => wert !== null && (nadel === null ? wert.toLowerCase().includes(text) : suchform(wert).includes(nadel));
  return zeilen.filter(
    (z) =>
      (!nur || (nur === "bebucht" ? z.bebucht : z.eigen)) &&
      (!art || z.art === art) &&
      (!text || (/^\d+$/.test(text) ? z.account.startsWith(text) : [z.name, z.wofuer, z.kategorie, z.zeile].some(enthaelt))),
  );
}

export function kontenplanExportAdresse(format: "csv" | "pdf", suche: KontenplanSuche): string {
  const params = new URLSearchParams(Object.entries(suche).flatMap(([key, wert]) => (wert ? [[key, String(wert)]] : [])));
  return `/api/kontenplan/${format}${params.size > 0 ? `?${params}` : ""}`;
}
