import { isCustomRate, istGegenstand } from "@haben/core";
import { taxRateDate } from "../../../lib/tax-rate-field.ts";
import { saetzeOhnePosition } from "./-beleg-pruefung.ts";
import type { Detail } from "./-beleg-vorschau.tsx";
import { firmaImFormular } from "./-beleg-vorsteuer.ts";
import type { DocumentFormState } from "./-beleg-zustand.ts";

/**
 * Ob der Beleg ohne Steuersatz auskommt: Wer als Kleinunternehmer brutto erfasst, bucht den Bruttobetrag, der Satz ändert
 * daran nichts (§ 19 Abs. 1 UStG). Er bleibt stehen, wo er zählt: bei § 13b und Erwerb, bei Nettobeträgen, bei Gegenständen
 * wegen der Nettogrenzen (§ 6 Abs. 2 EStG, auch ohne Vorsteuerabzug) und wenn zu einem Satz etwas zu klären ist.
 */
export function ohneSteuersatz(f: DocumentFormState, data: Detail): boolean {
  if (!firmaImFormular(data, f).kleinunternehmer || (data.document.lockedAt && data.document.vorsteuerAbzug)) return false;
  if (f.reverseCharge || f.basis !== "brutto" || f.positionen.length === 0 || saetzeOhnePosition(f, false).length > 0) return false;
  return f.positionen.every(
    (p) => !istGegenstand(p.category) && !isCustomRate(p.taxRate, taxRateDate(f)) && !f.error(`position-satz-${p.key}`) && !f.error(`steuer-${p.taxRate}`),
  );
}
