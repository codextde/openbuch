import { AKTE_ART_KEYS, AKTE_ARTEN, AKTE_KATEGORIEN, type AkteArt, type AkteKategorie, akteZeitText } from "@haben/core";
import { formatDate } from "../../lib/format.ts";
import { HOECHSTENS_GEWAEHLT } from "../../lib/personalakte.ts";
import type { getPersonalakte } from "../../server/functions/personalakte.ts";
import type { SelectGroup } from "../Select.tsx";

export type Stand = Awaited<ReturnType<typeof getPersonalakte>>;
export type Dokument = Stand["dokumente"][number];
export type Filter = { person?: string; art?: string; zeit?: string; suche?: string; papierkorb?: true };

export type FilterWechsel = Partial<Record<Exclude<keyof Filter, "papierkorb">, string | undefined>>;

const KATEGORIEN = Object.keys(AKTE_KATEGORIEN) as AkteKategorie[];

export const ART_GRUPPEN: SelectGroup[] = KATEGORIEN.map((kategorie) => ({
  title: AKTE_KATEGORIEN[kategorie],
  options: AKTE_ART_KEYS.filter((art) => AKTE_ARTEN[art].kategorie === kategorie).map((art) => ({ value: art, label: AKTE_ARTEN[art].label })),
}));

/** Für den Filter: vorn alles, dann je Gruppe die Gruppe selbst und ihre Arten */
export const FILTER_GRUPPEN: SelectGroup[] = [
  { title: "Alle", options: [{ value: "", label: "Alle Arten" }, ...KATEGORIEN.map((k) => ({ value: k as string, label: AKTE_KATEGORIEN[k] as string }))] },
  ...ART_GRUPPEN.filter((g) => g.options.length > 1),
];

const LAENGE = { tag: 10, monat: 7, jahr: 4 } as const;

/** Die Zeit in der Form, die zur Art gehört; fehlt ihr etwas, kommt es aus dem heutigen Tag */
export function zeitFuer(art: AkteArt, zeit: string, heute: string): string {
  const n = LAENGE[AKTE_ARTEN[art].zeit];
  return (zeit.length >= n ? zeit : heute).slice(0, n);
}

export const titelVon = (d: Pick<Dokument, "art" | "zeit">): string => `${AKTE_ARTEN[d.art].label} ${akteZeitText(d.zeit)}`;
export const fristText = (d: Pick<Dokument, "frist">): string => (d.frist.bis ? `bis ${formatDate(d.frist.bis)}` : "noch offen");

const alsAdresse = (werte: Record<string, string | true | undefined>): string => {
  const p = new URLSearchParams(Object.entries(werte).flatMap(([k, v]) => (v ? [[k, String(v)]] : [])));
  return `/api/personalakte-zip?${p}`;
};
export const zipFilter = (f: Filter): string => alsAdresse({ ...f });
/** null, wenn die Auswahl zu groß für eine Adresse ist */
export const zipAuswahl = (schluessel: readonly string[]): string | null =>
  schluessel.length > HOECHSTENS_GEWAEHLT ? null : alsAdresse({ auswahl: schluessel.join(",") });
