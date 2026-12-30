import { z } from "zod/mini";
import type { ActionMenuItem } from "../components/MoreActionsMenu.tsx";
import { zeitraumFelder } from "./listen-zeitraum.ts";
import { UMSATZ_FILTER } from "./umsatz-filter.ts";

/* Auswahl der Umsatzliste in der Adresse der Dateien (/api/umsaetze/<format>); Namen und Werte wie auf der Bankseite */

const schalter = z.optional(z.literal("true"));

export const umsatzDateiSuche = z.object({
  konto: z.union([z.uuid(), z.literal("alle")]),
  filter: z.enum(UMSATZ_FILTER),
  suche: z.optional(z.string().check(z.maxLength(100))),
  sort: z.optional(z.enum(["datum", "gegenpartei", "betrag", "status"])),
  dir: z.optional(z.enum(["auf", "ab"])),
  ...zeitraumFelder,
  bewegung: z.optional(z.enum(["zugang", "abgang"])),
  dublette: schalter,
  ohneauszug: schalter,
});

type Auswahl = { [K in keyof z.infer<typeof umsatzDateiSuche>]?: unknown };

export function umsatzDateiAdresse(format: "csv" | "xlsx", { konto, filter, suche, sort, dir, von, bis, bewegung, dublette, ohneauszug }: Auswahl): string {
  const werte = Object.entries({ konto, filter, suche, sort, dir, von, bis, bewegung, dublette, ohneauszug });
  return `/api/umsaetze/${format}?${new URLSearchParams(werte.flatMap(([key, wert]) => (wert ? [[key, String(wert)]] : [])))}`;
}

/** Menüpunkte: die gezeigten Umsätze mit Filter, Suche und Zeitraum als Datei */
export const listeAlsDatei = (auswahl: Auswahl): ActionMenuItem[] => [
  { key: "liste-csv", label: "Gezeigte Umsätze als CSV", icon: "download", trenner: true, href: umsatzDateiAdresse("csv", auswahl) },
  { key: "liste-xlsx", label: "Gezeigte Umsätze für Excel", icon: "download", href: umsatzDateiAdresse("xlsx", auswahl) },
];
