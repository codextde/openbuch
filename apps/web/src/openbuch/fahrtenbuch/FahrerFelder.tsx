import { type FahrerFeld, vortag } from "@haben/core";
import { AddButton } from "../../components/AddButton.tsx";
import { AnlageDatumFeld } from "../../components/AnlageDatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";

export interface FahrerZeile {
  fahrerId: string;
  von: string;
  /** Letzter Tag, leer ohne Ende */
  bis: string;
}

/** Wer den Wagen von wann bis wann fährt. Beginnt ein neuer Fahrer, endet der offene Zeitraum davor am Tag vorher. */
export function FahrerFelder({
  zeilen,
  setZeilen,
  personen,
  error,
}: {
  zeilen: readonly FahrerZeile[];
  setZeilen: (zeilen: FahrerZeile[]) => void;
  personen: { value: string; label: string; description: string }[];
  error: (feld: FahrerFeld) => string | undefined;
}) {
  const setZeile = (i: number, neu: Partial<FahrerZeile>) => setZeilen(zeilen.map((z, j) => (j === i ? { ...z, ...neu } : z)));
  const setVon = (i: number, von: string) => {
    const alt = zeilen[i]?.von;
    const schliessen = (z: FahrerZeile) => z.von !== "" && von > z.von && (z.bis === "" || (alt && z.bis === vortag(alt)));
    setZeilen(zeilen.map((z, j) => (j === i ? { ...z, von } : j === i - 1 && schliessen(z) ? { ...z, bis: vortag(von) } : z)));
  };
  return (
    <>
      {zeilen.map((z, i) => (
        <div key={i} className={zeilen.length > 1 ? "stack sub-group" : "stack"} style={{ gap: 12 }} role="group" aria-label={`Fahrer ${i + 1}`}>
          <Field label="Fahrer" error={error(`${i}.fahrerId`)}>
            {(control) => <Select {...control} value={z.fahrerId} options={personen} onChange={(fahrerId) => setZeile(i, { fahrerId })} />}
          </Field>
          <div className="form-row cols-2">
            <Field label="Fährt ihn seit" error={error(`${i}.von`)}>
              {(control) => <AnlageDatumFeld {...control} value={z.von} onChange={(von) => setVon(i, von)} />}
            </Field>
            <Field label="Bis (leer: noch immer)" error={error(`${i}.bis`)}>
              {(control) => <AnlageDatumFeld {...control} value={z.bis} min={z.von || undefined} onChange={(bis) => setZeile(i, { bis })} />}
            </Field>
          </div>
          {zeilen.length > 1 && (
            <div>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => setZeilen(zeilen.filter((_, j) => j !== i))}>
                Fahrer {i + 1} entfernen
              </button>
            </div>
          )}
        </div>
      ))}
      <AddButton flush onClick={() => setZeilen([...zeilen, { fahrerId: "", von: "", bis: "" }])}>
        Weiterer Fahrer
      </AddButton>
    </>
  );
}
