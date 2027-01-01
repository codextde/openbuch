import { STORNOGRUENDE } from "@haben/core";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";

const ANDERER = "anderer";

/**
 * Grund eines Stornos oder einer Korrektur: ein üblicher oder eigener Text; freiwillig, steht danach am Beleg und im Protokoll.
 * `wert` ist der gespeicherte Text beim Öffnen.
 */
export function StornoGrundFeld({ art, wert = "", onChange }: { art: keyof typeof STORNOGRUENDE; wert?: string; onChange: (grund: string) => void }) {
  const gruende: readonly string[] = STORNOGRUENDE[art];
  const [wahl, setWahl] = useState(!wert || gruende.includes(wert) ? wert : ANDERER);
  return (
    <>
      <Field label="Grund (optional)">
        {(control) => (
          <Select
            {...control}
            value={wahl}
            options={[
              { value: "", label: "Keine Angabe" },
              ...gruende.map((grund) => ({ value: grund, label: grund })),
              { value: ANDERER, label: "Anderer Grund" },
            ]}
            onChange={(value) => {
              setWahl(value);
              onChange(value === ANDERER ? "" : value);
            }}
          />
        )}
      </Field>
      {wahl === ANDERER && (
        <Field label="Welcher?">
          {(control) => <input {...control} type="text" maxLength={500} defaultValue={wert} onChange={(event) => onChange(event.target.value)} />}
        </Field>
      )}
    </>
  );
}

/** Der Grund steht nur auf Wunsch auf dem Beleg, den der Kunde bekommt */
export function GrundDrucken({ checked, disabled, onChange }: { checked: boolean; disabled: boolean; onChange: (drucken: boolean) => void }) {
  return (
    <div>
      <label className="checkbox">
        <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
        Grund auf dem Beleg nennen
      </label>
    </div>
  );
}
