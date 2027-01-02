import { datumDeutsch } from "@haben/core";
import { Field } from "../../components/Field.tsx";

/** Ladenkasse, die heute Bargeld von Kunden annimmt, und seit wann */
export type LaufendeLadenkasse = { name: string; seit: string } | null;

/** Bargeld von Kunden mit einem Datum vor der Ladenkasse braucht einen Grund. Gelesen wird per FormData als `nachtrag` */
export function NachtragFeld({ ladenkasse, datum }: { ladenkasse: LaufendeLadenkasse; datum: string }) {
  if (!ladenkasse || !datum || datum >= ladenkasse.seit) return null;
  return (
    <Field
      label="Grund für den Nachtrag"
      hint={`Seit dem ${datumDeutsch(ladenkasse.seit)} läuft deine Ladenkasse. Warum trägst du das erst jetzt ein? Der Grund steht danach auch unter „Für das Finanzamt“.`}
      style={{ gridColumn: "1 / -1" }}
    >
      {(control) => <input {...control} name="nachtrag" required minLength={3} maxLength={300} />}
    </Field>
  );
}

export const nachtragAus = (form: FormData): string => String(form.get("nachtrag") ?? "").trim();
