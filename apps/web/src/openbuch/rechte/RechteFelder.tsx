import { useId } from "react";
import { Field } from "../../components/Field.tsx";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { Select } from "../../components/Select.tsx";
import type { Rolle } from "../../lib/rollen.ts";
import { type BereichWahl, bereichWahlen, type Grenze, vergebbareVorlagen } from "./auswahl.ts";
import { type Bereich, gleicheRechte, type Rechte, type Stufe } from "./bereiche.ts";

const EINZELN = "einzeln";

/**
 * Rechte eines Zugangs: eine Vorlage, mit „Einzeln festlegen“ darunter je Bereich, was die Person darf. Rollen ohne einzelne Rechte (Inhaber, Angebote und Rechnungen) zeigen nichts.
 */
export function RechteFelder({
  role,
  rechte,
  einzeln,
  grenze,
  onChange,
}: {
  role: Rolle;
  rechte: Rechte;
  einzeln: boolean;
  grenze: Grenze;
  onChange: (rechte: Rechte, einzeln: boolean) => void;
}) {
  const vorlagen = vergebbareVorlagen(role, grenze);
  const wahlen = bereichWahlen(role, grenze);
  const vorlage = vorlagen.find((v) => gleicheRechte(v.rechte, rechte));
  if (wahlen.length === 0) return null;
  const setze = (bereich: Bereich, stufe: Stufe | "") => {
    const { [bereich]: _, ...rest } = rechte;
    onChange(stufe ? { ...rest, [bereich]: stufe } : rest, true);
  };
  return (
    <>
      <Field label="Rechte" hint={einzeln ? undefined : vorlage?.hinweis} announceHint>
        {(control) => (
          <Select
            {...control}
            value={einzeln ? (vorlage?.key ?? EINZELN) : (vorlage?.key ?? "")}
            options={[...vorlagen.map((v) => ({ value: v.key, label: v.label })), { value: EINZELN, label: "Einzeln festlegen" }]}
            onChange={(key) => {
              const gewaehlt = vorlagen.find((v) => v.key === key);
              onChange(gewaehlt?.rechte ?? rechte, einzeln || !gewaehlt);
            }}
          />
        )}
      </Field>
      {einzeln && (
        <FieldGroup label="Je Bereich" className="rechte-liste">
          {wahlen.map((wahl) => (
            <BereichZeile key={wahl.bereich} wahl={wahl} stufe={rechte[wahl.bereich] ?? ""} onChange={(stufe) => setze(wahl.bereich, stufe)} />
          ))}
        </FieldGroup>
      )}
    </>
  );
}

function BereichZeile({ wahl, stufe, onChange }: { wahl: BereichWahl; stufe: Stufe | ""; onChange: (stufe: Stufe | "") => void }) {
  const id = useId();
  return (
    <div className="rechte-zeile">
      <div>
        <label id={`${id}-label`} htmlFor={id}>
          {wahl.label}
        </label>
        <span id={`${id}-hinweis`} className="small muted">
          {wahl.hinweis}
        </span>
      </div>
      <Select
        id={id}
        className={stufe ? "" : "rechte-ohne"}
        aria-describedby={`${id}-hinweis`}
        value={wahl.optionen.some(({ value }) => value === stufe) ? stufe : ""}
        options={wahl.optionen}
        onChange={(value) => onChange(value as Stufe | "")}
      />
    </div>
  );
}
