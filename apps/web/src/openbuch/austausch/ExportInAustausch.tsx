import { bwaZeitraumText, kalenderjahr } from "@haben/core";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { EXPORT_HEADER } from "../../lib/download.ts";
import { datevZeitraum, exportAdresse, type ExportWahl } from "../../lib/export-auswahl.ts";
import { InAustauschLegen, useKannAblegen } from "./InAustauschLegen.tsx";

interface Datei {
  label: string;
  url: string;
  name: string;
  headers?: Record<string, string>;
}

/** Was sich auf der Seite „Exporte“ für den gewählten Zeitraum herunterladen lässt */
function dateienFuer(wahl: ExportWahl): Datei[] {
  const { jahr, art, zeitraum } = wahl;
  const datev = datevZeitraum(wahl);
  const archivJahr = kalenderjahr(zeitraum.bis);
  return [
    ...(datev === null
      ? []
      : [
          {
            label: "DATEV-Buchungsstapel",
            url: `/api/datev/${jahr}${datev ? `?zeitraum=${datev}` : ""}`,
            name: "EXTF_Buchungsstapel.csv",
            headers: { [EXPORT_HEADER]: "1" },
          },
        ]),
    { label: "Bankumsätze (ZIP)", url: exportAdresse("bankumsaetze", zeitraum), name: "Bankumsaetze.zip" },
    { label: "Rechnungen (CSV)", url: exportAdresse("rechnungen", zeitraum), name: "Rechnungsliste.csv" },
    { label: "Belege (CSV)", url: exportAdresse("belege", zeitraum), name: "Belegliste.csv" },
    { label: "Rechnungen und Belege mit Dateien (ZIP)", url: exportAdresse("dateien", zeitraum), name: "Rechnungen_Belege.zip" },
    {
      label: "Saldenliste (CSV)",
      url: `/api/konten/${jahr}?${art === "frei" ? `von=${zeitraum.von}&bis=${zeitraum.bis}` : `zeitraum=${art}`}`,
      name: "Saldenliste.csv",
    },
    { label: "Kontenblätter (CSV)", url: exportAdresse("kontenblaetter", zeitraum), name: "Kontenblaetter.csv" },
    { label: "Kunden und Lieferanten (CSV)", url: exportAdresse("kontaktkonten", zeitraum), name: "Kontaktkonten.csv" },
    { label: `Jahresarchiv ${archivJahr} (ZIP)`, url: `/api/export/${archivJahr}`, name: `Jahresarchiv_${archivJahr}.zip` },
  ];
}

/** Karte auf der Seite „Exporte“: einen Export gleich in den Austausch legen, statt ihn herunterzuladen */
export function ExportInAustausch({ wahl }: { wahl: ExportWahl }) {
  const kann = useKannAblegen();
  const [gewaehlt, setGewaehlt] = useState(0);
  if (!kann) return null;
  const dateien = dateienFuer(wahl);
  const index = Math.min(gewaehlt, dateien.length - 1);
  const { url, name, headers } = dateien[index]!;
  return (
    <section className="card stack" aria-labelledby="export-austausch-heading">
      <h2 id="export-austausch-heading">An die Steuerberatung</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Legt den Export {bwaZeitraumText(wahl.zeitraum)} gleich in den Austausch, bis 100 MB. Deine Steuerberatung sieht ihn dort als neu.
      </p>
      <Field label="Datei">
        {(control) => (
          <select {...control} value={index} onChange={(e) => setGewaehlt(Number(e.target.value))}>
            {dateien.map(({ label }, i) => (
              <option key={label} value={i}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="actions">
        <InAustauschLegen url={url} filename={name} {...(headers && { headers })} />
      </div>
    </section>
  );
}
