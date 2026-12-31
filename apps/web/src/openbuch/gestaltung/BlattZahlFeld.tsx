import { type Blatt, BLATT_GRENZEN, blattFehler, type BlattZahl } from "@haben/core";
import { Field } from "../../components/Field.tsx";

export interface BlattFelderProps {
  blatt: Blatt;
  onChange: (teil: Partial<Blatt>) => void;
  /** Fehler, die erst beim Speichern zu sehen sind (use-blatt-pruefung.ts) */
  error: (key: BlattZahl) => string | undefined;
  /** Während des Speicherns */
  disabled?: boolean | undefined;
}

/** Erste Zahl der Eingabe, höchstens drei Ziffern: Aus „45,5“ oder „45 mm“ wird 45 */
function zahlAusEingabe(text: string): number | null {
  const ziffern = /\d{1,3}/.exec(text)?.[0];
  return ziffern === undefined ? null : Number(ziffern);
}

/** Ganze mm oder Prozent, leer = wie im Layout. Zu groß steht gleich beim Tippen da, zu klein kann noch werden */
export function BlattZahlFeld({
  feld,
  label,
  hinweis,
  describedBy,
  blatt,
  onChange,
  error,
  disabled,
}: BlattFelderProps & { feld: BlattZahl; label: string; hinweis?: string; describedBy?: string | undefined }) {
  const { min, max, leer } = BLATT_GRENZEN[feld];
  const wert = blatt[feld];
  const einheit = feld === "logoProzent" ? "%" : "mm";
  const fehler = error(feld) ?? (wert !== null && wert >= min ? (blattFehler(blatt, feld) ?? undefined) : undefined);
  return (
    <Field
      label={`${label} (${einheit})`}
      hint={fehler ? undefined : (hinweis ?? `${min} bis ${max}\u00a0${einheit}, leer ${leer}\u00a0${einheit}`)}
      error={fehler}
      describedBy={describedBy}
    >
      {(control) => (
        <input
          {...control}
          inputMode="numeric"
          autoComplete="off"
          value={wert ?? ""}
          disabled={disabled}
          onChange={(event) => onChange({ [feld]: zahlAusEingabe(event.target.value) })}
        />
      )}
    </Field>
  );
}
