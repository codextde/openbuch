import { formatEuro } from "@haben/core";
import { KzFehler, kzFeld } from "./-zeitraum-feldfehler.tsx";
import type { KzEingabe } from "./-zeitraum-kennzahlen.tsx";
import { SourcesTable, SourcesToggle } from "./-zeitraum-quellen.tsx";
import type { kennzahlZeilen, Ustva } from "./-zeitraum-zeilen.ts";

type Paar = ReturnType<typeof kennzahlZeilen>["rcRows" | "andereRows"][number];

/** Zeile mit eigener Kennzahl für die Steuer: § 13b (46/47, 84/85), andere Steuersätze (35/36, 95/98) */
export function PaarZeile<K extends "revenue" | "inputTax">({ row, kind, shown, eingabe }: { row: Paar; kind: K; shown: Ustva; eingabe: KzEingabe }) {
  const { locked, editable, values, update, openSources, toggleSources } = eingabe;
  return (
    <div>
      <div className="kz-row">
        <div className="kz-num">
          {row.kz}/{row.taxKz}
        </div>
        <div className="kz-label">
          <label htmlFor={`kz-${row.kz}`}>{row.label}</label>
          {!locked && (
            <SourcesToggle
              kind={kind}
              rows={row.sources}
              open={openSources === row.kz}
              controls={`kz-${row.kz}-quellen`}
              onToggle={() => toggleSources(row.kz)}
            />
          )}
        </div>
        {editable ? (
          <>
            <input
              id={`kz-${row.kz}`}
              inputMode="decimal"
              value={values[row.base]}
              onChange={(event) => update(row.base, event.target.value)}
              {...kzFeld(eingabe, row.base, `kz-${row.kz}`)}
            />
            <input
              id={`kz-${row.taxKz}`}
              aria-label={`Steuer zu Kz ${row.kz} (Kz ${row.taxKz})`}
              inputMode="decimal"
              value={values[row.tax]}
              onChange={(event) => update(row.tax, event.target.value)}
              {...kzFeld(eingabe, row.tax, `kz-${row.taxKz}`)}
            />
          </>
        ) : (
          <>
            <output id={`kz-${row.kz}`} className="kz-amount">
              {formatEuro(shown[row.base])}
            </output>
            <div className="kz-amount">{formatEuro(shown[row.tax])}</div>
          </>
        )}
        <KzFehler eingabe={eingabe} field={row.base} id={`kz-${row.kz}`} />
        <KzFehler eingabe={eingabe} field={row.tax} id={`kz-${row.taxKz}`} />
      </div>
      {!locked && openSources === row.kz && <SourcesTable id={`kz-${row.kz}-quellen`} kind={kind} rows={row.sources} />}
    </div>
  );
}
