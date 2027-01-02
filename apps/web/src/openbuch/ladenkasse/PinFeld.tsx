import { Field } from "../../components/Field.tsx";

/** Admin-PIN einer TSE im Drucker. OpenBuch fragt danach, wann immer es sie braucht, und speichert sie nicht */
export const PinFeld = ({ wert, onChange, error }: { wert: string; onChange: (wert: string) => void; error: string | undefined }) => (
  <Field label="Admin-PIN der TSE" hint="Die fünf Ziffern, die du bei der Einrichtung notiert hast. OpenBuch speichert sie nicht." error={error}>
    {(feld) => (
      <input
        {...feld}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={5}
        required
        value={wert}
        onChange={(event) => onChange(event.target.value)}
      />
    )}
  </Field>
);

export const pinFehler = (wert: string): string | null => (/^\d{5}$/.test(wert.trim()) ? null : "Trag die fünf Ziffern der Admin-PIN ein.");
