import { fahrradWert, formatEuro, type LohnFahrrad } from "@haben/core";
import { AddButton } from "../AddButton.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { Abschnitt, type AbschnittProps } from "../MitarbeiterAbschnitte.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import { BetragFeld } from "./BetragFeld.tsx";
import { NEUES_FAHRRAD } from "./fahrzeuge.ts";

/* Betriebliche Fahrräder im Mitarbeiterformular (lohn-fahrrad.ts in @haben/core); Werte und Prüfung in fahrzeuge.ts */

function Fahrrad({
  r,
  i,
  set,
  remove,
  error,
}: {
  r: LohnFahrrad;
  i: number;
  set: (teil: Partial<LohnFahrrad>) => void;
  remove: () => void;
  error: AbschnittProps["error"];
}) {
  const name = r.bezeichnung || `Fahrrad ${i + 1}`;
  return (
    <div className="stack sub-group" style={{ gap: 12 }} role="group" aria-label={name}>
      <div className="form-row cols-2">
        <Field label="Bezeichnung (optional)">
          {(control) => <input {...control} value={r.bezeichnung} onChange={(e) => set({ bezeichnung: e.target.value })} maxLength={60} autoComplete="off" />}
        </Field>
        <BetragFeld
          label="Preisempfehlung in Euro"
          hint="Des Herstellers bei der ersten Nutzung, mit Zubehör und Umsatzsteuer"
          value={r.preis}
          onChange={(preis) => set({ preis })}
          error={error(`radPreis${i}`)}
        />
        <Field label="Überlassen ab" hint="Ein angefangener Monat zählt voll" error={error(`radAb${i}`)}>
          {(control) => <DatumFeld {...control} value={r.ab} onChange={(ab) => set({ ab })} required />}
        </Field>
        <Field label="Überlassen bis (optional)" error={error(`radBis${i}`)}>
          {(control) => <DatumFeld {...control} value={r.bis ?? ""} onChange={(bis) => set({ bis: bis || null })} />}
        </Field>
      </div>
      <Optionsfelder
        label="Wie bekommt die Person das Rad?"
        options={[
          { value: "zusatz", label: "Zusätzlich zum Lohn: steuer- und beitragsfrei" },
          { value: "umwandlung", label: "Gegen einen Teil des Lohns (Gehaltsumwandlung)" },
        ]}
        value={r.zusaetzlich ? "zusatz" : "umwandlung"}
        onChange={(wahl) => set(wahl === "zusatz" ? { zusaetzlich: true, umwandlung: 0 } : { zusaetzlich: false })}
      />
      <div className="form-row cols-2">
        {!r.zusaetzlich && (
          <BetragFeld
            label="Umwandlung im Monat in Euro"
            hint="Um so viel sinkt der Lohn vor Steuern, etwa um die Leasingrate"
            value={r.umwandlung}
            onChange={(umwandlung) => set({ umwandlung })}
          />
        )}
        <BetragFeld
          label="Eigenanteil aus dem Netto in Euro (optional)"
          hint="Mindert den Sachbezug und die Auszahlung"
          value={r.nutzungsentgelt}
          onChange={(nutzungsentgelt) => set({ nutzungsentgelt })}
        />
      </div>
      {!r.zusaetzlich && r.preis >= 100_00 && r.ab && (
        <p className="small muted" style={{ margin: 0 }}>
          Zu versteuern je Monat: <span className="amount">{formatEuro(Math.max(0, fahrradWert(r) - r.nutzungsentgelt))}</span>. Fahrten zur Arbeit sind darin
          enthalten.
        </p>
      )}
      <div className="actions" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={remove}>
          Entfernen<span className="visually-hidden">: {name}</span>
        </button>
      </div>
    </div>
  );
}

export function Fahrraeder({ w, set, error }: AbschnittProps) {
  const { fahrraeder } = w;
  const setze = (neu: LohnFahrrad[]) => set("fahrraeder", neu);
  return (
    <Abschnitt titel="Fahrrad">
      {fahrraeder.length > 0 && (
        <p className="field-hint" style={{ margin: 0 }}>
          Fahrräder und Pedelecs mit Unterstützung bis 25 km/h. Ein S-Pedelec mit Kennzeichen trägst du als Dienstwagen ein. Endet die Überlassung, setz das
          Ende; entfernt fehlt das Rad auch in früheren Monaten.
        </p>
      )}
      {fahrraeder.map((r, i) => (
        <Fahrrad
          key={i}
          r={r}
          i={i}
          error={error}
          set={(teil) => setze(fahrraeder.map((alt, j) => (j === i ? { ...alt, ...teil } : alt)))}
          remove={() => setze(fahrraeder.filter((_, j) => j !== i))}
        />
      ))}
      {fahrraeder.length < 5 && (
        <AddButton flush onClick={() => setze([...fahrraeder, NEUES_FAHRRAD])}>
          Fahrrad hinzufügen
        </AddButton>
      )}
    </Abschnitt>
  );
}
