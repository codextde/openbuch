import { type BescheinigungZeile, istLohnartKey, LOHNARTEN, type Lohnart } from "../lohnarten.ts";
import type { Cents } from "../money.ts";

/** Summen der Bezüge, die in eigenen Zeilen der Lohnsteuerbescheinigung stehen */
export function bescheinigungZeilen(
  bestandteile: readonly { lohnart?: string; betrag: Cents; sachbezug?: "kfz"; pauschal?: object; freistellung?: BescheinigungZeile }[],
): Partial<Record<BescheinigungZeile, Cents>> {
  const summen: Partial<Record<BescheinigungZeile, Cents>> = {};
  for (const { lohnart: key, betrag, sachbezug, pauschal, freistellung } of bestandteile) {
    // Wege mit dem Dienstwagen, soweit pauschal versteuert (§ 41b Abs. 1 Satz 2 Nr. 7 EStG)
    const ausArt = sachbezug === "kfz" && pauschal ? 18 : key && istLohnartKey(key) ? (LOHNARTEN[key] as Lohnart).zeile : undefined;
    const zeile = freistellung ?? ausArt;
    // Kurzarbeitergeld bildet der Rechenkern; Krankengeld in seiner Höhe gehört nicht hinein (LStH, Anhang 23 I Nr. 5)
    for (const z of key === "kurzarbeitergeld" ? ([15, "15a"] as const) : zeile ? [zeile] : []) summen[z] = (summen[z] ?? 0) + betrag;
  }
  return summen;
}
