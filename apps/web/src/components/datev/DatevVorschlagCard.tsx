import { useRouteContext } from "@tanstack/react-router";
import { useState } from "react";
import { jahrText, laufendesJahr } from "../../lib/jahre.ts";
import { ZeitraumFeld } from "../DatevDownload.tsx";
import { Field } from "../Field.tsx";
import { DatevBelegpaket } from "./DatevBelegpaket.tsx";

/** Belege mit Rechnungsdaten für eine Kanzlei, die selbst bucht: ohne Buchungsstapel, ohne Berater- und Mandantennummer */
export function DatevVorschlagCard({ years, aktuellesJahr }: { years: number[]; aktuellesJahr: number }) {
  const { wirtschaftsjahr, wirtschaftsjahrBeginn, berichtsTag } = useRouteContext({ from: "/_app" });
  const vorgabe = Math.min(aktuellesJahr, laufendesJahr(wirtschaftsjahrBeginn, berichtsTag));
  const [year, setYear] = useState(years.includes(vorgabe) ? vorgabe : (years[0] ?? vorgabe));
  const [zeitraumKey, setZeitraumKey] = useState("");
  const [zeigen, setZeigen] = useState(false);
  return (
    <section className="card" aria-labelledby="datev-vorschlag-heading">
      <h2 id="datev-vorschlag-heading">Nur Belege für DATEV</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Bucht deine Steuerberatung selbst, bekommt sie hier Rechnungen und Belege als ZIP, je Beleg mit Datum, Nummer, Beträgen und einem Vorschlag für das
        Konto. Auch noch nicht gebuchte Belege sind dabei.
      </p>
      <div className="form-grid">
        <Field label="Jahr">
          {(control) => (
            <select {...control} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {jahrText(y, wirtschaftsjahr)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <ZeitraumFeld year={year} value={zeitraumKey} onChange={setZeitraumKey} />
      </div>
      {zeigen ? (
        <DatevBelegpaket year={year} zeitraumKey={zeitraumKey} modus="vorschlag" />
      ) : (
        <div className="actions">
          <button type="button" className="btn" onClick={() => setZeigen(true)}>
            Belege zusammenstellen
          </button>
        </div>
      )}
    </section>
  );
}
