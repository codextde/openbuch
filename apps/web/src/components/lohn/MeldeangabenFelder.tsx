import { KRANKENKASSEN_NAMEN, type Meldeangaben } from "@haben/core";
import { useId } from "react";
import type { AbschnittProps } from "../MitarbeiterAbschnitte.tsx";
import { Field } from "../Field.tsx";
import { Select } from "../Select.tsx";
import { LEERE_ANGABEN } from "./mitarbeiter-zusatz.ts";

/* Angaben, die nur Meldungen und Krankmeldungen brauchen: Verhältnis zum Arbeitgeber, eigene Krankenkasse im Minijob */

const setzer =
  ({ w, set }: AbschnittProps) =>
  (patch: Meldeangaben) =>
    set("angaben", { ...(w.angaben ?? { ...LEERE_ANGABEN, kinder: null }), ...patch });

const VERHAELTNIS = {
  "": "nichts davon",
  familie: "Ehegatte, Lebenspartner, Kind oder Enkel des Inhabers",
  gesellschafter: "geschäftsführend und an der GmbH beteiligt",
} as const;

/** Statuskennzeichen der Anmeldung; in einer Kapitalgesellschaft ist der Arbeitgeber die Firma, verwandt ist dort niemand mit ihm */
export function VerhaeltnisFeld(props: AbschnittProps) {
  if (props.w.art !== "beschaeftigt") return null;
  const wert = props.w.angaben?.verhaeltnis ?? "";
  return (
    <Field
      label="Verhältnis zum Arbeitgeber"
      hint={wert ? "Steht als Kennzeichen in der Anmeldung; danach prüft die Rentenversicherung den Status" : "Für die Anmeldung zur Sozialversicherung"}
    >
      {(control) => (
        <Select
          {...control}
          value={wert}
          onChange={(key) => setzer(props)({ verhaeltnis: key as keyof typeof VERHAELTNIS })}
          options={Object.entries(VERHAELTNIS).map(([value, label]) => ({ value, label }))}
        />
      )}
    </Field>
  );
}

/** Im Minijob gehen die Beiträge an die Minijob-Zentrale; Krankmeldung und Krankengeld laufen über die Kasse der Person */
export function EigeneKasseFelder(props: AbschnittProps) {
  const namen = useId();
  if (props.w.art !== "minijob" || props.w.krankenversicherung === "privat") return null;
  const setze = setzer(props);
  return (
    <div className="form-row cols-2">
      <Field label="Krankenkasse der Person (optional)" hint="Für die Abfrage der Krankmeldung">
        {(control) => (
          <input
            {...control}
            value={props.w.angaben?.eigeneKasse ?? ""}
            onChange={(e) => setze({ eigeneKasse: e.target.value })}
            list={namen}
            maxLength={100}
            autoComplete="off"
          />
        )}
      </Field>
      <Field label="Betriebsnummer dieser Kasse (optional)" error={props.error("eigeneKasseBetriebsnummer")}>
        {(control) => (
          <input
            {...control}
            value={props.w.angaben?.eigeneKasseBetriebsnummer ?? ""}
            onChange={(e) => setze({ eigeneKasseBetriebsnummer: e.target.value })}
            inputMode="numeric"
            className="mono"
            maxLength={8}
            autoComplete="off"
          />
        )}
      </Field>
      <datalist id={namen}>
        {KRANKENKASSEN_NAMEN.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </div>
  );
}
