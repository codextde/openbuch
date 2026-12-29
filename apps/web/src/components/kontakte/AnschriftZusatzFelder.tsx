import { glnProblem, normalizeGln } from "@haben/core";
import { ANSCHRIFT_ARTEN, ANSCHRIFT_ART_LABEL, type AnschriftArt, fuerRechnung, type WeitereAnschrift } from "../../lib/empfaenger.ts";
import { Field } from "../Field.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";

/** Was eine weitere Anschrift am Kontakt neben der Anschrift trägt: Verwendung, eigener Name, Mail für Rechnungen und GLN */
export interface AnschriftZusatz {
  art: AnschriftArt;
  bezeichnung: string;
  email: string;
  gln: string;
}

export const anschriftZusatz = (anschrift: WeitereAnschrift | null): AnschriftZusatz => ({
  art: anschrift?.art ?? "lieferung",
  bezeichnung: anschrift?.bezeichnung ?? "",
  email: anschrift?.email ?? "",
  gln: anschrift?.gln ?? "",
});

export const anschriftZusatzFehler = ({ gln }: AnschriftZusatz) => ({ gln: glnProblem(normalizeGln(gln)) });

/** Die Verwendung über der Anschrift: Sie bestimmt, wo die Anschrift zur Wahl steht */
export function AnschriftVerwendung({ value, onChange }: { value: AnschriftZusatz; onChange: (patch: Partial<AnschriftZusatz>) => void }) {
  return (
    <div style={{ gridColumn: "1 / -1" }}>
      <Optionsfelder
        label="Gilt für"
        options={ANSCHRIFT_ARTEN.map((art) => ({ value: art, label: ANSCHRIFT_ART_LABEL[art] }))}
        value={value.art}
        onChange={(art) => onChange({ art })}
      />
    </div>
  );
}

export function AnschriftZusatzFelder({
  value,
  onChange,
  error,
}: {
  value: AnschriftZusatz;
  onChange: (patch: Partial<AnschriftZusatz>) => void;
  error: (key: "gln") => string | undefined;
}) {
  const text = (key: "bezeichnung" | "email" | "gln") => ({
    value: value[key],
    onChange: (e: { target: { value: string } }) => onChange({ [key]: e.target.value }),
    autoComplete: "off",
  });
  return (
    <>
      <Field label="Bezeichnung (optional)" hint="Kurzer Name für die Auswahl, etwa „Zentrale“.">
        {(control) => <input {...control} {...text("bezeichnung")} maxLength={60} />}
      </Field>
      <Field label="GLN (optional)" hint="13 Ziffern, steht nur in der E-Rechnung." error={error("gln")}>
        {(control) => <input {...control} {...text("gln")} inputMode="numeric" maxLength={20} />}
      </Field>
      {fuerRechnung({ ...value, name: "", strasse: "", plz: "", ort: "", land: "", vorgabe: false }) && (
        <Field
          label="E-Mail (optional)"
          hint="Rechnungen an diese Anschrift gehen dorthin statt an die Adressen des Kontakts."
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => <input {...control} {...text("email")} type="email" maxLength={200} />}
        </Field>
      )}
    </>
  );
}
