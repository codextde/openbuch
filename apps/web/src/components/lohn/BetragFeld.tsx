import { formatDecimal, parseEuro } from "@haben/core";
import { type ReactNode, useState } from "react";
import { Field } from "../Field.tsx";

/** Betrag in Euro, der sofort in Cent ankommt; leer ist 0 */
export function BetragFeld({
  label,
  value,
  onChange,
  error,
  hint,
}: {
  label: string;
  value: number;
  onChange: (cents: number) => void;
  error?: string | undefined;
  hint?: ReactNode;
}) {
  const [text, setText] = useState(value ? formatDecimal(value) : "");
  return (
    <Field label={label} error={error} hint={hint}>
      {(control) => (
        <input
          {...control}
          value={text}
          inputMode="decimal"
          placeholder="0,00"
          autoComplete="off"
          onChange={(e) => {
            setText(e.target.value);
            onChange(parseEuro(e.target.value) ?? 0);
          }}
        />
      )}
    </Field>
  );
}
