import { type Cents, formatEuro } from "@haben/core";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import type { getGesellschafterSteuern } from "../../server/functions/gesellschafter-steuer.ts";

export type Steuern = NonNullable<Awaited<ReturnType<typeof getGesellschafterSteuern>>["steuern"]>;
export type Steuerzeile = Steuern["rows"][number];

type Spalte = { titel: string; wert: (r: Steuerzeile) => Cents | null; fett?: boolean };

/** Nur Spalten mit Beträgen; ohne Sonderbetrieb und Ergänzungsbilanz bleiben Gewinnanteil und Einkünfte */
function spalten({ rows }: Steuern): Spalte[] {
  const alle: (Spalte & { immer?: boolean })[] = [
    { titel: "Gewinnanteil", wert: (r) => r.gewinnanteil, immer: true },
    { titel: "Ergänzungsbilanz", wert: (r) => r.ergaenzung },
    { titel: "Vergütungen", wert: (r) => r.sonderbetrieb.verguetungen },
    { titel: "Sonderbetrieb", wert: (r) => r.sonderbetrieb.einnahmen - r.sonderbetrieb.ausgaben },
    { titel: "Einkünfte", wert: (r) => r.einkuenfte, immer: true, fett: true },
    { titel: "§ 15a EStG", wert: (r) => r.korrektur15a },
    { titel: "Gewerbesteuer", wert: (r) => r.gewst?.gewst ?? null },
  ];
  return alle.filter((s) => s.immer || rows.some((r) => (s.wert(r) ?? 0) !== 0));
}

const Betrag = ({ cent, fett }: { cent: Cents | null; fett?: boolean }) => (
  <td className={`num${cent !== null && cent < 0 ? " betrag-negativ" : ""}`}>
    {cent === null || (cent === 0 && !fett) ? <span className="muted">–</span> : fett ? <strong>{formatEuro(cent)}</strong> : formatEuro(cent)}
  </td>
);

/** Was auf jeden Gesellschafter entfällt; am Ende der Zeile lassen sich Angaben außerhalb der Bücher eintragen */
export function Steuertabelle({ steuern, onAngaben }: { steuern: Steuern; onAngaben: ((zeile: Steuerzeile) => void) | null }) {
  const sichtbar = spalten(steuern);
  return (
    <ScrollTable className="report-table">
      <thead>
        <tr>
          <th scope="col">Gesellschafter</th>
          <th scope="col" className="num">
            Anteil
          </th>
          {sichtbar.map((s) => (
            <th key={s.titel} scope="col" className="num">
              {s.titel}
            </th>
          ))}
          {onAngaben && (
            <th scope="col">
              <span className="visually-hidden">Aktionen</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {steuern.rows.map((r) => (
          <tr key={r.number}>
            <th scope="row">{r.name}</th>
            <td className="num">{r.gewicht === null ? "–" : `${r.gewicht}/${steuern.gewichtSumme}`}</td>
            {sichtbar.map((s) => (
              <Betrag key={s.titel} cent={s.wert(r)} fett={s.fett} />
            ))}
            {onAngaben && (
              <td className="num">
                <button type="button" className="btn btn-sm" onClick={() => onAngaben(r)} aria-label={`Angaben zu ${r.name}`}>
                  Angaben
                </button>
              </td>
            )}
          </tr>
        ))}
        <tr style={{ fontWeight: 600 }}>
          <th scope="row">Summe</th>
          <td />
          {sichtbar.map((s) => (
            <Betrag key={s.titel} cent={steuern.rows.reduce((summe, r) => summe + (s.wert(r) ?? 0), 0)} />
          ))}
          {onAngaben && <td />}
        </tr>
      </tbody>
    </ScrollTable>
  );
}
