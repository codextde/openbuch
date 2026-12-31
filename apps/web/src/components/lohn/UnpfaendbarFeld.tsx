import { unpfaendbarMoeglich } from "@haben/core";
import type { Lohnart } from "./bezug.ts";

/** Kennzeichnet einen Bezug, den eine Pfändung nicht erreicht; nur bei Personen mit einer Pfändung */
export function UnpfaendbarFeld({
  art,
  gepfaendet,
  wert,
  onChange,
}: {
  art: Lohnart | undefined;
  gepfaendet: boolean;
  wert: boolean;
  onChange: (wert: boolean) => void;
}) {
  if (!art || !unpfaendbarMoeglich(art.key, art) || !(gepfaendet || wert)) return null;
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input type="checkbox" checked={wert} onChange={(e) => onChange(e.target.checked)} aria-describedby="bezug-unpfaendbar-hinweis" />
        Unpfändbar
      </label>
      <span id="bezug-unpfaendbar-hinweis" className="field-hint">
        Zählt bei der Pfändung nicht mit, etwa eine Gefahrenzulage, eine Aufwandsentschädigung oder Geld für einen festen Zweck (§§ 850a und 851 ZPO).
        Überstunden, Urlaubs- und Weihnachtsgeld und steuerfreie Zuschläge nimmt OpenBuch selbst heraus.
      </span>
    </div>
  );
}
