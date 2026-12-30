import { STORNOGRUENDE } from "@haben/core";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";

const ANDERER = "anderer";

/** Grund eines Stornos im Bestätigungsdialog: ein üblicher oder eigener Text; freiwillig, steht danach am Storno und im Protokoll */
export function StornoGrundFeld({ art, onChange }: { art: keyof typeof STORNOGRUENDE; onChange: (grund: string) => void }) {
  const [wahl, setWahl] = useState("");
  return (
    <>
      <Field label="Grund (optional)">
        {(control) => (
          <Select
            {...control}
            value={wahl}
            options={[
              { value: "", label: "Keine Angabe" },
              ...STORNOGRUENDE[art].map((grund) => ({ value: grund as string, label: grund as string })),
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
        <Field label="Welcher?">{(control) => <input {...control} type="text" maxLength={500} onChange={(event) => onChange(event.target.value)} />}</Field>
      )}
    </>
  );
}
