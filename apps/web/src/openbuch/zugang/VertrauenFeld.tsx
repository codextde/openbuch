import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";
import { VERTRAUEN_HEADER, VERTRAUEN_TAGE } from "./vertrauen.ts";

export const vertrauensKopf = (tage: string) => (tage ? { headers: { [VERTRAUEN_HEADER]: tage } } : undefined);

/** Beim zweiten Schritt der Anmeldung: ob dieser Browser den Code eine Weile nicht mehr braucht */
export function VertrauenFeld({ tage, onChange }: { tage: string; onChange: (tage: string) => void }) {
  return (
    <Field label="Diesem Browser vertrauen" hint={tage ? "Nur auf deinem eigenen Gerät. Das Passwort brauchst du weiter." : undefined} announceHint>
      {(control) => (
        <Select
          {...control}
          value={tage}
          options={[{ value: "", label: "Nein, Code jedes Mal eingeben" }, ...VERTRAUEN_TAGE.map((n) => ({ value: String(n), label: `${n} Tage ohne Code` }))]}
          onChange={onChange}
        />
      )}
    </Field>
  );
}
