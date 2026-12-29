import type { ActionMenuItem } from "../../../components/MoreActionsMenu.tsx";
import { gefuellt, istAnteil, type PositionState } from "./-beleg-positionen.ts";
import type { DocumentFormState } from "./-beleg-zustand.ts";

/**
 * Menüpunkt für nachberechnete Umsatzsteuer (§ 31 Abs. 5 UStDV): Der Betrag der Position wird die Steuer laut Beleg, ihr
 * Netto 0 €. Nur für die einzige Position ihres Satzes, denn die Steuer steht je Satz am Beleg; bei § 13b und Erwerb weist
 * der Lieferant keine aus.
 */
export function nurUmsatzsteuerPunkt(
  f: Pick<DocumentFormState, "positionen" | "reverseCharge" | "updatePosition" | "setSteuerLautBeleg" | "steuerGehalten">,
  p: PositionState,
): ActionMenuItem | null {
  if (f.reverseCharge || p.taxRate === 0 || p.category === "anlage" || p.net === 0 || !p.betrag.trim()) return null;
  if (f.positionen.some((x) => istAnteil(x) && x.parentKey === p.key)) return null;
  if (gefuellt(f.positionen).some((x) => x.key !== p.key && x.taxRate === p.taxRate)) return null;
  return {
    key: "nur-umsatzsteuer",
    label: "Nur Umsatzsteuer, kein Netto",
    onSelect: () => {
      f.updatePosition(p.key, { betrag: "0,00" });
      f.steuerGehalten.current.delete(p.taxRate);
      f.setSteuerLautBeleg((vorher) => ({ ...vorher, [p.taxRate]: p.betrag }));
    },
  };
}
