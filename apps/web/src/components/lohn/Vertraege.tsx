import { formatEuro, formatHundredths, type LohnVorsorge, type LohnVwl, parsePercent, VORSORGE_WEGE, type VorsorgeWeg, zuschussBetrag } from "@haben/core";
import { useState } from "react";
import { AddButton } from "../AddButton.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { ibanAnzeige, IbanInput } from "../IbanInput.tsx";
import { Abschnitt, type AbschnittProps } from "../MitarbeiterAbschnitte.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import { BetragFeld } from "./BetragFeld.tsx";
import { ABSTAENDE, neueVorsorge, neueVwl, type VertragFeld, vorsorgeTeile } from "./vertraege.ts";

/* Betriebsrente und vermögenswirksame Leistungen im Mitarbeiterformular (lohn-vorsorge.ts, lohn-vwl.ts in @haben/core) */

interface VertragProps<T> {
  v: T;
  i: number;
  set: (teil: Partial<T>) => void;
  remove: () => void;
  error: AbschnittProps["error"];
}

/** Wie der Beitrag zum Anbieter kommt, Aussetzen und Entfernen; bei beiden Arten gleich */
function Zahlung({
  v,
  set,
  remove,
  name,
  error,
}: Omit<VertragProps<Pick<LohnVorsorge, "lastschrift" | "iban" | "zweck" | "ruht">>, "i" | "error"> & { name: string; error: string | undefined }) {
  return (
    <>
      <Optionsfelder
        label="Zahlung"
        options={[
          { value: "ueberweisung", label: "Überweisung" },
          { value: "lastschrift", label: "Lastschrift, wird abgebucht" },
        ]}
        value={v.lastschrift ? "lastschrift" : "ueberweisung"}
        onChange={(wahl) => set({ lastschrift: wahl === "lastschrift" })}
      />
      {!v.lastschrift && (
        <div className="form-row cols-2">
          <Field label="IBAN des Empfängers (optional)" hint="Für die Überweisung aus OpenBuch" error={error}>
            {(control) => (
              <IbanInput
                {...control}
                value={ibanAnzeige(v.iban)}
                onChange={(iban) => set({ iban })}
                className="mono"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </Field>
          <Field label="Verwendungszweck (optional)" hint="Leer lassen für Vertragsnummer, Name und Monat">
            {(control) => <input {...control} value={v.zweck} onChange={(e) => set({ zweck: e.target.value })} maxLength={140} autoComplete="off" />}
          </Field>
        </div>
      )}
      <div className="actions" style={{ justifyContent: "space-between" }}>
        <label className="checkbox">
          <input type="checkbox" checked={v.ruht} onChange={(e) => set({ ruht: e.target.checked })} />
          Ruht, zurzeit kein Beitrag
        </label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={remove}>
          Entfernen<span className="visually-hidden">: {name}</span>
        </button>
      </div>
    </>
  );
}

const feld = (error: AbschnittProps["error"], name: string, i: number) => error(`${name}${i}` as VertragFeld);

function Zuschuss({ v, set, error }: { v: LohnVorsorge; set: (teil: Partial<LohnVorsorge>) => void; error: string | undefined }) {
  const [text, setText] = useState(() => formatHundredths(v.zuschuss).replace(/,00$/, ""));
  return (
    <Field label="Zuschuss auf die Umwandlung in Prozent" hint="Pflicht sind 15 %, soweit die Firma Beiträge spart (§ 1a Abs. 1a BetrAVG)" error={error}>
      {(control) => (
        <input
          {...control}
          value={text}
          inputMode="decimal"
          autoComplete="off"
          onChange={(e) => {
            setText(e.target.value);
            // Eine Eingabe, die keine Zahl ist, meldet die Prüfung am Feld
            set({ zuschuss: parsePercent(e.target.value) ?? -1 });
          }}
        />
      )}
    </Field>
  );
}

function Vorsorge({ v, i, set, remove, error }: VertragProps<LohnVorsorge>) {
  const name = v.anbieter || `Vertrag ${i + 1}`;
  const gesamt = v.arbeitgeber + v.umwandlung + zuschussBetrag(v);
  return (
    <div className="stack sub-group" style={{ gap: 12 }} role="group" aria-label={name}>
      <div className="form-row cols-2">
        <Field label="Art der Vorsorge">
          {(control) => (
            <select {...control} value={v.weg} onChange={(e) => set({ weg: e.target.value as VorsorgeWeg })}>
              {(Object.keys(VORSORGE_WEGE) as VorsorgeWeg[]).map((weg) => (
                <option key={weg} value={weg}>
                  {VORSORGE_WEGE[weg]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Versicherung oder Kasse" error={feld(error, "vorsorgeAnbieter", i)}>
          {(control) => (
            <input {...control} value={v.anbieter} onChange={(e) => set({ anbieter: e.target.value })} maxLength={70} autoComplete="off" required />
          )}
        </Field>
        <Field label="Vertragsnummer (optional)">
          {(control) => (
            <input {...control} value={v.vertragsnummer} onChange={(e) => set({ vertragsnummer: e.target.value })} maxLength={60} autoComplete="off" />
          )}
        </Field>
        <Field label="Wie oft">
          {(control) => (
            <select {...control} value={v.abstand} onChange={(e) => set({ abstand: Number(e.target.value) as LohnVorsorge["abstand"] })}>
              {([1, 3, 6, 12] as const).map((abstand) => (
                <option key={abstand} value={abstand}>
                  {ABSTAENDE[abstand]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Erster Beitrag" hint="Der Monat zählt ganz" error={feld(error, "vorsorgeAb", i)}>
          {(control) => <DatumFeld {...control} value={v.ab} onChange={(ab) => set({ ab })} required />}
        </Field>
        <Field label="Letzter Beitrag (optional)" error={feld(error, "vorsorgeBis", i)}>
          {(control) => <DatumFeld {...control} value={v.bis ?? ""} onChange={(bis) => set({ bis: bis || null })} />}
        </Field>
        <BetragFeld
          label="Beitrag der Firma in Euro"
          hint="Zusätzlich zum Lohn, ohne den Zuschuss"
          value={v.arbeitgeber}
          onChange={(arbeitgeber) => set({ arbeitgeber, ...(arbeitgeber === 0 ? { foerderung: false } : {}) })}
          error={feld(error, "vorsorgeFirma", i)}
        />
        <BetragFeld
          label="Umwandlung aus dem Lohn in Euro"
          hint="Um so viel sinkt der Lohn vor Steuern, je Beitrag"
          value={v.umwandlung}
          onChange={(umwandlung) => set({ umwandlung })}
        />
        {v.umwandlung > 0 && <Zuschuss v={v} set={set} error={feld(error, "vorsorgeZuschuss", i)} />}
      </div>
      {v.umwandlung > 0 && (
        <label className="checkbox">
          <input type="checkbox" checked={v.einmalzahlung} onChange={(e) => set({ einmalzahlung: e.target.checked })} />
          Umgewandelt wird eine Einmalzahlung des Monats, etwa Weihnachtsgeld
        </label>
      )}
      {v.arbeitgeber > 0 && (
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={v.foerderung}
              onChange={(e) => set({ foerderung: e.target.checked })}
              aria-describedby={`vorsorge-foerderung-${i}`}
            />
            Förderbetrag für Geringverdiener nutzen
          </label>
          <span id={`vorsorge-foerderung-${i}`} className="field-hint">
            30 % vom Beitrag der Firma zurück über die Lohnsteuer-Anmeldung. Der Vertrag muss eine Rente zahlen und seine Abschlusskosten über die Laufzeit
            verteilen (§ 100 EStG).
          </span>
        </div>
      )}
      {v.foerderung && (
        <BetragFeld
          label="Beitrag der Firma im Jahr 2016 in Euro (optional)"
          hint="Nur wenn es den Vertrag damals schon gab: Gefördert ist dann höchstens, was seitdem dazugekommen ist"
          value={v.beitrag2016}
          onChange={(beitrag2016) => set({ beitrag2016 })}
        />
      )}
      {gesamt > 0 && v.zuschuss >= 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          An {name} gehen <span className="amount">{formatEuro(gesamt)}</span> je Beitrag: {vorsorgeTeile(v)}.
        </p>
      )}
      <Zahlung v={v} set={set} remove={remove} name={name} error={feld(error, "vorsorgeIban", i)} />
    </div>
  );
}

function Vwl({ v, i, set, remove, error }: VertragProps<LohnVwl>) {
  const name = v.institut || `Vertrag ${i + 1}`;
  return (
    <div className="stack sub-group" style={{ gap: 12 }} role="group" aria-label={name}>
      <div className="form-row cols-2">
        <Field label="Bank, Bausparkasse oder Fonds" error={feld(error, "vwlInstitut", i)}>
          {(control) => (
            <input {...control} value={v.institut} onChange={(e) => set({ institut: e.target.value })} maxLength={70} autoComplete="off" required />
          )}
        </Field>
        <Field label="Vertragsnummer (optional)">
          {(control) => (
            <input {...control} value={v.vertragsnummer} onChange={(e) => set({ vertragsnummer: e.target.value })} maxLength={60} autoComplete="off" />
          )}
        </Field>
        <Field label="Erster Beitrag" hint="Der Monat zählt ganz" error={feld(error, "vwlAb", i)}>
          {(control) => <DatumFeld {...control} value={v.ab} onChange={(ab) => set({ ab })} required />}
        </Field>
        <Field label="Letzter Beitrag (optional)" error={feld(error, "vwlBis", i)}>
          {(control) => <DatumFeld {...control} value={v.bis ?? ""} onChange={(bis) => set({ bis: bis || null })} />}
        </Field>
        <BetragFeld label="Betrag im Monat in Euro" value={v.betrag} onChange={(betrag) => set({ betrag })} error={feld(error, "vwlBetrag", i)} />
        <BetragFeld
          label="Davon von der Firma in Euro (optional)"
          hint="Zusätzlich zum Lohn, steuer- und beitragspflichtig"
          value={v.arbeitgeber}
          onChange={(arbeitgeber) => set({ arbeitgeber })}
          error={feld(error, "vwlFirma", i)}
        />
      </div>
      <Zahlung v={v} set={set} remove={remove} name={name} error={feld(error, "vwlIban", i)} />
    </div>
  );
}

export function Vertraege({ w, set, error }: AbschnittProps) {
  const { vorsorge, vwl } = w;
  const setVorsorge = (neu: LohnVorsorge[]) => set("vorsorge", neu);
  const setVwl = (neu: LohnVwl[]) => set("vwl", neu);
  return (
    <>
      <Abschnitt titel="Betriebsrente">
        {vorsorge.length > 0 && (
          <p className="field-hint" style={{ margin: 0 }}>
            Beiträge sind im Jahr bis 8 % der Beitragsbemessungsgrenze steuerfrei und bis 4 % beitragsfrei. Endet ein Vertrag, setz den letzten Beitrag;
            entfernt fehlt er auch in früheren Monaten.
          </p>
        )}
        {vorsorge.map((v, i) => (
          <Vorsorge
            key={v.id}
            {...{ v, i, error }}
            set={(teil) => setVorsorge(vorsorge.map((alt) => (alt.id === v.id ? { ...alt, ...teil } : alt)))}
            remove={() => setVorsorge(vorsorge.filter((alt) => alt.id !== v.id))}
          />
        ))}
        {vorsorge.length < 5 && (
          <AddButton flush onClick={() => setVorsorge([...vorsorge, neueVorsorge()])}>
            Vertrag zur Betriebsrente hinzufügen
          </AddButton>
        )}
      </Abschnitt>
      {(w.art !== "ggf" || vwl.length > 0) && (
        <Abschnitt titel="Vermögenswirksame Leistungen">
          {vwl.map((v, i) => (
            <Vwl
              key={v.id}
              {...{ v, i, error }}
              set={(teil) => setVwl(vwl.map((alt) => (alt.id === v.id ? { ...alt, ...teil } : alt)))}
              remove={() => setVwl(vwl.filter((alt) => alt.id !== v.id))}
            />
          ))}
          {vwl.length < 3 && (
            <AddButton flush onClick={() => setVwl([...vwl, neueVwl()])}>
              Vermögenswirksame Leistungen hinzufügen
            </AddButton>
          )}
        </Abschnitt>
      )}
    </>
  );
}
