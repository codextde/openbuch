import type { OssDirekt } from "@haben/core";
import { useId, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { Field } from "../../components/Field.tsx";
import { OSS_LAENDER } from "../../components/OssFelder.tsx";
import { Select } from "../../components/Select.tsx";

const NEIN = "nein";

/**
 * Zahlung oder Bareinnahme mit deutscher Umsatzsteuer: Ging Ware oder Digitales an einen Privatkunden in einem anderen EU-Land,
 * zählt der Verkauf zur Schwelle von 10.000 €. Zugeklappt, weil es die Ausnahme ist.
 */
export function EuKundeWahl({
  value,
  buchungstag,
  jeUmsatz = false,
  onChange,
}: {
  value: OssDirekt | null | undefined;
  buchungstag: string;
  /** Mehrere Umsätze auf einmal: Es zählt je Umsatz der Tag der Zahlung */
  jeUmsatz?: boolean | undefined;
  onChange: (wahl: OssDirekt | null) => void;
}) {
  const id = useId();
  const [offen, setOffen] = useState(Boolean(value));
  return (
    <EinklappAbschnitt
      id={id}
      titel="Privatkunde in einem anderen EU-Land"
      kurz={OSS_LAENDER.find((l) => l.value === value?.land)?.label}
      offen={offen}
      onOffen={setOffen}
    >
      <div className="form-row cols-2">
        <Field label="Land des Kunden" hint="Bei Ware, wohin sie geht. Der Verkauf zählt dann zur Schwelle von 10.000 €.">
          {(control) => (
            <Select
              {...control}
              value={value?.land ?? NEIN}
              options={[{ value: NEIN, label: "Nein" }, ...OSS_LAENDER]}
              onChange={(land) => onChange(land === NEIN ? null : { land, leistungstag: value?.leistungstag ?? buchungstag })}
            />
          )}
        </Field>
        {value && !jeUmsatz && (
          <Field label="Leistungsdatum">
            {(control) => <DatumFeld {...control} value={value.leistungstag} required onChange={(tag) => onChange({ ...value, leistungstag: tag || "" })} />}
          </Field>
        )}
      </div>
    </EinklappAbschnitt>
  );
}
