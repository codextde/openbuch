import { type LohnVersorgungswerk, RENTENARTEN, type Rentenart } from "@haben/core";
import { Field } from "../Field.tsx";
import { ibanAnzeige, IbanInput } from "../IbanInput.tsx";
import type { AbschnittProps } from "../MitarbeiterAbschnitte.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { imRentenalter } from "./sonderfaelle.ts";

/* Rente, Versorgungswerk und Aktivrente im Mitarbeiterformular (lohn-versicherung.ts und lohn-aktivrente.ts in @haben/core) */

const NEUES_WERK: LohnVersorgungswerk = { name: "", mitgliedsnummer: "", firmenzahler: true, iban: "" };

/** Damit wäre die Person nach der Regelaltersgrenze frei in der Rentenversicherung, mit einem Versorgungswerk schon vorher */
const FREI: readonly string[] = ["altersvollrente", "versorgungswerk", "nie"] satisfies Rentenart[];

function Rente({ w, set, error }: AbschnittProps) {
  const alt = imRentenalter(w);
  const verzichten = FREI.includes(w.rente.art) && w.versorgungswerk === null;
  return (
    <div className="form-row cols-2">
      <Field
        label="Rente"
        error={error("rente")}
        hint={
          alt && w.rente.art === ""
            ? "Nach der Regelaltersgrenze hängen die Beiträge davon ab. Trag ein, was die Person bezieht. Mit einer Beamtenpension rechnest du sie extern ab."
            : "Sie bestimmt Beitragssatz und Beitragsgruppen"
        }
      >
        {(control) => (
          <select {...control} value={w.rente.art} onChange={(e) => set("rente", { art: e.target.value as "" | Rentenart, verzichtAb: null })}>
            <option value="">keine Angabe</option>
            {Object.entries(RENTENARTEN).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {verzichten && (
        <Field
          label="Zahlt weiter in die Rentenversicherung ein ab (optional)"
          hint="Mit schriftlichem Verzicht auf die Versicherungsfreiheit, frühestens ab dem Tag nach seinem Eingang (§ 5 Abs. 4 SGB VI)"
        >
          {(control) => (
            <MonthPicker
              {...control}
              value={w.rente.verzichtAb?.slice(0, 7) ?? ""}
              onChange={(monat) => set("rente", { ...w.rente, verzichtAb: monat ? `${monat}-01` : null })}
              placeholder="kein Verzicht"
              leeren="Kein Verzicht"
            />
          )}
        </Field>
      )}
    </div>
  );
}

function Versorgungswerk({ w, set, error }: AbschnittProps) {
  const werk = w.versorgungswerk;
  const setze = (patch: Partial<LohnVersorgungswerk>) => set("versorgungswerk", { ...(werk ?? NEUES_WERK), ...patch });
  return (
    <>
      <label className="checkbox">
        <input type="checkbox" checked={werk !== null} onChange={(e) => set("versorgungswerk", e.target.checked ? NEUES_WERK : null)} />
        Für ein Versorgungswerk von der Rentenversicherung befreit, etwa Ärzte, Apotheker, Architekten oder Anwälte
      </label>
      {werk && (
        <div className="stack sub-group" style={{ gap: 12 }} role="group" aria-label="Versorgungswerk">
          <div className="form-row cols-2">
            <Field label="Versorgungswerk" error={error("versorgungswerk")}>
              {(control) => <input {...control} value={werk.name} onChange={(e) => setze({ name: e.target.value })} maxLength={70} autoComplete="off" />}
            </Field>
            <Field label="Mitgliedsnummer" hint="Steht auf der Überweisung">
              {(control) => (
                <input
                  {...control}
                  value={werk.mitgliedsnummer}
                  onChange={(e) => setze({ mitgliedsnummer: e.target.value })}
                  maxLength={60}
                  autoComplete="off"
                />
              )}
            </Field>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={werk.firmenzahler} onChange={(e) => setze({ firmenzahler: e.target.checked })} />
            Der Betrieb überweist den ganzen Beitrag; sonst bekommt die Person den Zuschuss mit dem Lohn
          </label>
          {werk.firmenzahler && (
            <Field label="IBAN des Versorgungswerks" error={error("versorgungswerkIban")}>
              {(control) => (
                <IbanInput
                  {...control}
                  value={ibanAnzeige(werk.iban)}
                  onChange={(iban) => setze({ iban })}
                  className="mono"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </Field>
          )}
        </div>
      )}
    </>
  );
}

/** Was die Beiträge zur Rentenversicherung verändert; in Ausbildung, Studium und Schule nur, wenn schon etwas eingetragen ist */
export function RenteFelder(props: AbschnittProps) {
  const { w } = props;
  if (w.art === "ggf" || w.gruppe === "kurzfristig") return null;
  const besondere = w.gruppe !== "" && w.gruppe !== "geschaeftsfuehrung";
  return (
    <>
      {(!besondere || w.rente.art !== "") && <Rente {...props} />}
      {w.art === "beschaeftigt" && (!besondere || w.versorgungswerk !== null) && <Versorgungswerk {...props} />}
    </>
  );
}

/** Bestätigung zur Aktivrente; gefragt wird erst nach der Regelaltersgrenze */
export function AktivrenteFeld({ w, set }: AbschnittProps) {
  if (w.art !== "beschaeftigt" || !imRentenalter(w)) return null;
  return (
    <>
      <label className="checkbox">
        <input type="checkbox" checked={w.aktivrenteBestaetigt} onChange={(e) => set("aktivrenteBestaetigt", e.target.checked)} />
        Die Person hat bestätigt, dass kein anderer Arbeitgeber die Aktivrente berücksichtigt
      </label>
      <p className="field-hint">
        Bis zu 2.000 € im Monat sind steuerfrei (§ 3 Nr. 21 EStG). Die Bestätigung braucht es nur in Steuerklasse VI und für den vollen Betrag im Monat des
        Eintritts; leg sie zu den Lohnunterlagen.
      </p>
    </>
  );
}
