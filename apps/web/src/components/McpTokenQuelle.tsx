import { useId } from "react";
import { ALLE_QUELLEN } from "../lib/token-quelle.ts";
import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";
import "./mcp-token-anlegen.css";

/** Zu den Rechten der Quelle: die Quelle, mit rechnungen:festschreiben auch, ob unbezahlte Entwürfe */
export function DienstQuelle({
  festschreiben,
  quellen,
  finalizeSource,
  finalizeSourceError,
  finalizeUnpaid,
  busy,
  onFinalizeSourceChange,
  onFinalizeUnpaidChange,
}: {
  festschreiben: boolean;
  quellen: string[];
  finalizeSource: string;
  finalizeSourceError: string | undefined;
  finalizeUnpaid: boolean;
  busy: boolean;
  onFinalizeSourceChange: (quelle: string) => void;
  onFinalizeUnpaidChange: (aktiv: boolean) => void;
}) {
  const hinweisId = useId();
  return (
    <div className="token-dienst-quelle">
      <Field
        label="Quelle des Dienstes"
        hint={
          finalizeSource === ALLE_QUELLEN
            ? "Die gewählten Rechte gelten für alle Rechnungen und Lieferscheine, auch für die, die du selbst angelegt hast. Entwürfe eines KI-Assistenten schreibt trotzdem nur ein Mensch fest."
            : "Alle gewählten Rechte der Quelle gelten nur für Rechnungen und Lieferscheine dieser Quelle (externalSource), für keine anderen."
        }
        error={finalizeSourceError}
      >
        {(control) => (
          <Select
            {...control}
            name="finalizeSource"
            value={finalizeSource || null}
            onChange={onFinalizeSourceChange}
            options={[...quellen.map((quelle) => ({ value: quelle, label: quelle })), { value: ALLE_QUELLEN, label: "Alle, auch von Hand angelegte" }]}
            placeholder="Quelle wählen"
            required
            disabled={busy}
          />
        )}
      </Field>
      {festschreiben && (
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              name="finalizeUnpaid"
              checked={finalizeUnpaid}
              disabled={busy}
              aria-describedby={hinweisId}
              onChange={(e) => onFinalizeUnpaidChange(e.currentTarget.checked)}
            />
            Auch unbezahlte Entwürfe festschreiben
          </label>
          <span className="field-hint" id={hinweisId}>
            Sonst nur „Bereits bezahlt“. Mit dem Haken entstehen offene Rechnungen mit Überweisung oder Lastschrift ohne Klick in Haben.
          </span>
        </div>
      )}
    </div>
  );
}
