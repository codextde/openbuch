import { currentYear } from "@haben/core";
import { useState } from "react";
import { InAustauschLegen } from "../openbuch/austausch/InAustauschLegen.tsx";
import { Field } from "./Field.tsx";

/** Jahresarchiv als ZIP herunterladen (Einstellungen); `years` kommt aus dem Loader */
export function ExportCard({ years }: { years: number[] }) {
  const [year, setYear] = useState(() => currentYear());

  return (
    <section className="card" aria-labelledby="export-heading">
      <h2 id="export-heading">Jahresarchiv</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Alle Rechnungen, Belege, Buchungen, Bankumsätze und Voranmeldungen eines Jahres als ZIP, mit den unveränderten Originaldateien, CSV-Tabellen und
        Prüfsummen. Für die Aufbewahrung (10 Jahre) zusätzlich zum Backup ablegen.
      </p>
      <Field label="Jahr">
        {(control) => (
          <select {...control} value={year} onChange={(event) => setYear(Number(event.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="actions">
        <a className="btn" href={`/api/export/${year}`} download>
          ZIP herunterladen
        </a>
        <InAustauschLegen url={`/api/export/${year}`} filename={`Jahresarchiv_${year}.zip`} />
      </div>
    </section>
  );
}
