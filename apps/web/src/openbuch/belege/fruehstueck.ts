import type { Cents, Fruehstuecksanteil } from "@haben/core";
import { bruttoZerlegen } from "../../lib/betragszeile.ts";
import { type Basis, betragText, neuePosition, type PositionState } from "../../routes/_app/belege/-beleg-positionen.ts";

/* Nimmt das eigene Frühstück aus den Positionen einer Hotelrechnung heraus; Netto und Steuer je Satz bleiben, wie sie auf der Rechnung stehen */

const REISE: readonly PositionState["category"][] = ["uebernachtung", "reisenebenkosten"];

/** Positionen, aus denen das Frühstück kommen kann; eine mit Privatanteil nicht */
const quellen = (positionen: readonly PositionState[]) =>
  positionen.filter((p) => REISE.includes(p.category) && !positionen.some((q) => q.parentKey === p.key));

/** Steuersatz des Zimmers, zu dem ein Frühstück im Zimmerpreis gehört */
export const zimmersatz = (positionen: readonly PositionState[]) =>
  positionen.filter((p) => p.category === "uebernachtung").toSorted((a, b) => (b.net ?? 0) - (a.net ?? 0))[0]?.taxRate ?? 700;

/** Die neuen Positionen oder der Satz, der sagt, was fehlt */
export function fruehstueckHerausnehmen(positionen: readonly PositionState[], anteile: readonly Fruehstuecksanteil[], basis: Basis): PositionState[] | string {
  return anteile.reduce<PositionState[] | string>(
    (stand, { taxRate, brutto }) => (typeof stand === "string" ? stand : einSatz(stand, taxRate, bruttoZerlegen(brutto, taxRate).net, basis)),
    [...positionen],
  );
}

function einSatz(positionen: PositionState[], taxRate: number, net: Cents, basis: Basis): PositionState[] | string {
  if (net <= 0) return positionen;
  const moeglich = quellen(positionen).filter((p) => p.taxRate === taxRate);
  // Steht das Frühstück schon als eigene Position da, bekommt sie nur die andere Kategorie; ein Cent Unterschied kommt vom Runden
  const eigene = moeglich.find((p) => Math.abs((p.net ?? 0) - net) <= 1);
  if (eigene) return positionen.map((p) => (p === eigene ? { ...p, category: "eigeneVerpflegung", ownAccountId: "" } : p));
  const quelle = moeglich.toSorted((a, b) => (b.net ?? 0) - (a.net ?? 0))[0];
  if (!quelle || (quelle.net ?? 0) < net) return `Zu ${taxRate / 100} % steht bei Übernachtung und Nebenkosten nicht so viel auf dem Beleg.`;
  const mitNetto = (p: PositionState, betrag: Cents): PositionState => ({ ...p, net: betrag, betrag: betragText(betrag, quelle.taxRate, basis) });
  const fruehstueck = { ...neuePosition([quelle], quelle.taxRate), category: "eigeneVerpflegung" as const, ownAccountId: "", description: "Frühstück" };
  return positionen.flatMap((p) => (p === quelle ? [mitNetto(p, quelle.net! - net), mitNetto(fruehstueck, net)] : [p]));
}
