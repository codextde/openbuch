import { addDays } from "@haben/core";
import { useHeute } from "../lib/heute.ts";
import { type GueltigTage, spaetestesEnde } from "../lib/token-gueltigkeit.ts";
import { datumFehler } from "../lib/use-submit-check.ts";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { GUELTIGKEIT_OPTIONEN } from "./mcp-token-rechte.ts";
import { Select } from "./Select.tsx";

export interface Gueltigkeit {
  /** Tage als Text wie im Auswahlfeld, oder „datum“ */
  wahl: string;
  bis: string;
}
export const GUELTIG_START: Gueltigkeit = { wahl: "90", bis: "" };

export const gueltigkeitEingabe = ({ wahl, bis }: Gueltigkeit) => (wahl === "datum" ? { until: bis } : { days: Number(wahl) as GueltigTage });

const grenzen = (heute: string) => ({ min: addDays(heute, 1), max: spaetestesEnde(heute) });

export function gueltigkeitFehler({ wahl, bis }: Gueltigkeit, heute: string) {
  const { min, max } = grenzen(heute);
  return wahl === "datum" ? datumFehler(bis, min, max) : null;
}

/** Wie lange ein Token gilt: eine Dauer oder ein Datum bis in zwei Jahren */
export function TokenGueltigkeit({
  value,
  error,
  busy,
  onChange,
}: {
  value: Gueltigkeit;
  error: string | undefined;
  busy: boolean;
  onChange: (value: Gueltigkeit) => void;
}) {
  const { min, max } = grenzen(useHeute());
  return (
    <>
      <Field label="Gültig">
        {(control) => (
          <Select
            {...control}
            name="days"
            value={value.wahl}
            onChange={(wahl) => onChange({ ...value, wahl })}
            options={GUELTIGKEIT_OPTIONEN}
            disabled={busy}
          />
        )}
      </Field>
      {value.wahl === "datum" && (
        <Field label="Gültig bis einschließlich" error={error}>
          {(control) => (
            <DatumFeld {...control} required min={min} max={max} value={value.bis} disabled={busy} onChange={(bis) => onChange({ ...value, bis })} />
          )}
        </Field>
      )}
    </>
  );
}
