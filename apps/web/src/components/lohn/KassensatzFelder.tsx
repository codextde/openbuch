import type { Dispatch, SetStateAction } from "react";
import { AddButton } from "../AddButton.tsx";
import { Field } from "../Field.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import type { SatzFeld, SatzTexte } from "./kassensatz.ts";

/** Zusatzbeitrag, U1-Tarife mit der Wahl des Betriebs und U2 einer Krankenkasse ab einem Monat */
export function KassensatzFelder({
  t,
  setT,
  error,
}: {
  t: SatzTexte;
  setT: Dispatch<SetStateAction<SatzTexte>>;
  error: (feld: SatzFeld) => string | null | undefined;
}) {
  const tarif = (i: number, patch: Partial<SatzTexte["tarife"][number]>) =>
    setT((alt) => ({ ...alt, tarife: alt.tarife.map((z, j) => (j === i ? { ...z, ...patch } : z)) }));
  return (
    <>
      <div className="form-row cols-3">
        <Field label="Gelten ab">{(control) => <MonthPicker {...control} value={t.monat} onChange={(monat) => setT((alt) => ({ ...alt, monat }))} />}</Field>
        <Field label="Zusatzbeitrag in Prozent" error={error("zusatzbeitrag")}>
          {(control) => (
            <input {...control} value={t.zusatzbeitrag} onChange={(e) => setT((alt) => ({ ...alt, zusatzbeitrag: e.target.value }))} inputMode="decimal" />
          )}
        </Field>
        <Field label="Umlage U2 in Prozent" hint="Mutterschaft, für jeden Betrieb" error={error("u2")}>
          {(control) => <input {...control} value={t.u2} onChange={(e) => setT((alt) => ({ ...alt, u2: e.target.value }))} inputMode="decimal" />}
        </Field>
      </div>
      <fieldset className="lohn-tarife">
        <legend>Umlage U1 bei Krankheit</legend>
        <p className="field-hint">
          Die Kasse erstattet einen Teil der Lohnfortzahlung. Trag die Tarife aus ihrer Satzung ein und wähle deinen; die Wahl gilt für das ganze Kalenderjahr.
        </p>
        {t.tarife.map((z, i) => (
          <div key={i} className="lohn-tarif" role="group" aria-label={`Tarif ${i + 1}`}>
            <label className="checkbox">
              <input type="radio" name="u1-tarif" checked={t.gewaehlt === i} onChange={() => setT((alt) => ({ ...alt, gewaehlt: i }))} />
              Gewählt
            </label>
            <Field label="Erstattung in Prozent" error={error(`erstattung${i}`)}>
              {(control) => <input {...control} value={z.erstattung} onChange={(e) => tarif(i, { erstattung: e.target.value })} inputMode="decimal" />}
            </Field>
            <Field label="Umlage in Prozent" error={error(`satz${i}`)}>
              {(control) => <input {...control} value={z.satz} onChange={(e) => tarif(i, { satz: e.target.value })} inputMode="decimal" />}
            </Field>
          </div>
        ))}
        {t.tarife.length < 6 && (
          <AddButton flush onClick={() => setT((alt) => ({ ...alt, tarife: [...alt.tarife, { erstattung: "", satz: "" }], gewaehlt: alt.gewaehlt ?? 0 }))}>
            Tarif hinzufügen
          </AddButton>
        )}
      </fieldset>
    </>
  );
}
