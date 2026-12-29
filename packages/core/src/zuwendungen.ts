import type { ExpenseCategory } from "./kontenplan.ts";
import type { Cents } from "./money.ts";

/*
 * Freigrenzen je Person: Geschenke an Geschäftspartner im Wirtschaftsjahr (§ 4 Abs. 5 Satz 1 Nr. 1 EStG) und Sachbezüge an
 * Mitarbeiter im Kalendermonat (§ 8 Abs. 2 Satz 11 EStG). Wird eine überschritten, zählt der ganze Betrag, nicht nur der Rest.
 */

export const ZUWENDUNG_ARTEN = ["geschenk", "mitarbeiter"] as const;
export type ZuwendungArt = (typeof ZUWENDUNG_ARTEN)[number];

/** Kategorien, bei denen der Beleg nach Empfängern fragt */
export const ZUWENDUNG_KATEGORIEN: Record<ZuwendungArt, readonly ExpenseCategory[]> = {
  geschenk: ["geschenke", "geschenkeNichtAbziehbar"],
  mitarbeiter: ["personalFreiwillig"],
};

export const zuwendungsarten = (kategorien: readonly (string | null)[]): ZuwendungArt[] =>
  ZUWENDUNG_ARTEN.filter((art) => ZUWENDUNG_KATEGORIEN[art].some((kategorie) => kategorien.includes(kategorie)));

/**
 * Freigrenze der Art in dem Zeitraum, der an `beginn` anfängt. Geschenke: 50 € in Wirtschaftsjahren, die nach dem 31.12.2023
 * beginnen, davor 35 € (§ 52 Abs. 6 Satz 10 EStG). Sachbezüge: 50 € ab 2022, davor 44 €.
 */
export function zuwendungsgrenze(art: ZuwendungArt, beginn: string): Cents {
  if (art === "geschenk") return beginn > "2023-12-31" ? 50_00 : 35_00;
  return beginn >= "2022-01-01" ? 50_00 : 44_00;
}
