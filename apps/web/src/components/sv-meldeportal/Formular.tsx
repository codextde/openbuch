import type { Abschnitt } from "@haben/core";
import { useId } from "react";
import { Status } from "../Status.tsx";
import { KopierWert } from "./KopierWert.tsx";

/**
 * Ein Formular der Ausfüllliste, Abschnitt für Abschnitt in der Reihenfolge des SV-Meldeportals: links das Feld, in der
 * Mitte der Wert zum Abtippen, ein Klick kopiert ihn, rechts der Hinweis. Fehlt eine Pflichtangabe, steht das am Feld.
 */
export function Formular({ abschnitte, titel = "h4" }: { abschnitte: Abschnitt[]; titel?: "h3" | "h4" }) {
  return (
    <div className="stack" style={{ gap: 12 }}>
      {abschnitte.map((a) => (
        <AbschnittTabelle key={a.titel} abschnitt={a} titel={titel} />
      ))}
    </div>
  );
}

function AbschnittTabelle({ abschnitt, titel: Titel }: { abschnitt: Abschnitt; titel: "h3" | "h4" }) {
  const id = useId();
  return (
    <div className="stack" style={{ gap: 4 }}>
      <Titel id={id} style={{ margin: 0 }}>
        {abschnitt.titel}
      </Titel>
      <table className="report-table stack-table" aria-labelledby={id}>
        <thead>
          <tr>
            <th scope="col">Feld</th>
            <th scope="col">Eintragen</th>
            <th scope="col">Hinweis</th>
          </tr>
        </thead>
        <tbody>
          {abschnitt.felder.map((f) => (
            <tr key={f.name}>
              <th scope="row" data-label="Feld" style={{ fontWeight: 400 }}>
                {f.name}
                {f.schluessel && <span className="small muted"> ({f.schluessel})</span>}
              </th>
              <td data-label="Eintragen" style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600, overflowWrap: "anywhere" }}>
                {f.wert ? (
                  <KopierWert name={f.name} wert={f.wert} />
                ) : f.fehlt ? (
                  <Status tone="warn" emphasis="notice">
                    Fehlt
                  </Status>
                ) : (
                  <span className="muted">–</span>
                )}
              </td>
              <td data-label="Hinweis" className="small muted">
                {f.hinweis ?? ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
