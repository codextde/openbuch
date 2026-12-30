import { KRANKENKASSEN_NAMEN } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import type { AbschnittProps } from "../MitarbeiterAbschnitte.tsx";
import { Field } from "../Field.tsx";
import { Select } from "../Select.tsx";
import { prozent } from "./kassensatz.ts";

const ANDERE = "andere";

/**
 * Krankenkasse der Person: eine der hinterlegten, deren Sätze dann gelten, oder eine neue mit Name, Betriebsnummer und Sätzen.
 * Die neue legt das Speichern unter Krankenkassen an.
 */
export function KasseWahl({ w, set, text, feld, error, kassen: { kassen, u1Teilnahme } }: AbschnittProps) {
  const namen = useId();
  const gewaehlt = kassen.find((k) => k.betriebsnummer === w.krankenkasseBetriebsnummer);
  const [andere, setAndere] = useState(!gewaehlt && w.krankenkasse !== "");
  const eingeben = kassen.length === 0 || (andere && !gewaehlt);
  const privat = w.krankenversicherung === "privat";
  const hinweis = privat ? "Für Renten- und Arbeitslosenversicherung: die letzte gesetzliche oder eine gewählte Kasse" : undefined;
  return (
    <>
      {kassen.length > 0 && (
        <Field label="Krankenkasse" hint={hinweis}>
          {(control) => (
            <Select
              {...control}
              value={gewaehlt?.betriebsnummer ?? (andere ? ANDERE : "")}
              onChange={(nummer) => {
                const kasse = kassen.find((k) => k.betriebsnummer === nummer);
                setAndere(nummer === ANDERE);
                set("krankenkasse", kasse?.name ?? "");
                set("krankenkasseBetriebsnummer", kasse?.betriebsnummer ?? "");
              }}
              options={[
                ...(gewaehlt || andere ? [] : [{ value: "", label: "Noch nicht gewählt" }]),
                ...kassen.map((k) => ({ value: k.betriebsnummer, label: k.name })),
                { value: ANDERE, label: "Andere Krankenkasse" },
              ]}
            />
          )}
        </Field>
      )}
      {gewaehlt && (
        <p className="field-hint" style={{ margin: 0 }}>
          {!privat && `Zusatzbeitrag ${prozent(gewaehlt.zusatzbeitrag)} %, `}
          {u1Teilnahme === false ? "ohne U1" : gewaehlt.u1 === null ? "kein U1-Tarif gewählt" : `U1 ${prozent(gewaehlt.u1)} %`}, U2 {prozent(gewaehlt.u2)} %,{" "}
          {`seit ${formatDate(gewaehlt.gueltigAb)}`}. Ändern unter <Link to="/lohn/krankenkassen">Krankenkassen</Link>.
        </p>
      )}
      {eingeben && (
        <div className="form-row cols-2">
          <Field label={kassen.length > 0 ? "Name der Krankenkasse" : "Krankenkasse"} hint={kassen.length > 0 ? undefined : hinweis}>
            {(control) => <input {...control} {...feld("krankenkasse")} list={namen} maxLength={100} autoComplete="off" />}
          </Field>
          <Field label="Betriebsnummer der Krankenkasse" error={error("krankenkasseBetriebsnummer")}>
            {(control) => <input {...control} {...feld("krankenkasseBetriebsnummer")} inputMode="numeric" className="mono" autoComplete="off" />}
          </Field>
          {!privat && (
            <Field label="Zusatzbeitrag der Kasse in Prozent" error={error("zusatzbeitrag")}>
              {(control) => <input {...control} {...text("zusatzbeitrag")} inputMode="decimal" />}
            </Field>
          )}
          <Field label="Umlage U1 in Prozent" hint="Leer ohne Teilnahme am U1-Verfahren" error={error("u1Satz")}>
            {(control) => <input {...control} {...text("u1Satz")} inputMode="decimal" />}
          </Field>
          <Field label="Umlage U2 in Prozent" error={error("u2Satz")}>
            {(control) => <input {...control} {...text("u2Satz")} inputMode="decimal" />}
          </Field>
          <datalist id={namen}>
            {KRANKENKASSEN_NAMEN.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>
      )}
    </>
  );
}
