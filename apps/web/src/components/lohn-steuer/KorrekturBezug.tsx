import { formatEuro } from "@haben/core";
import { type FormEvent, useState } from "react";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { bezugLesen, bezugTexte, KEINE_FRAGEN, type Lohnart, satzVorgabe, type Stundensaetze } from "../lohn/bezug.ts";
import { lohnartGruppen } from "../lohn/BezugDialog.tsx";
import { UnpfaendbarFeld } from "../lohn/UnpfaendbarFeld.tsx";
import { Select } from "../Select.tsx";

export interface NeuerBezug {
  lohnart: string;
  bezeichnung: string;
  menge: number | null;
  satz: number | null;
  betrag: number | null;
  unpfaendbar: boolean;
}

/** Ein Bezug oder Abzug, der nur in der Korrektur eines Monats dazukommt; gespeichert wird er mit ihr */
export function KorrekturBezug({
  arten,
  person,
  monat,
  onNeu,
  onClose,
}: {
  arten: readonly Lohnart[];
  person: Stundensaetze & { stundenlohn: number | null; gepfaendet: boolean };
  monat: string;
  onNeu: (bezug: NeuerBezug) => void;
  onClose: () => void;
}) {
  const [t, setT] = useState(() => bezugTexte(null, monat, ""));
  const set = (teil: Partial<typeof t>) => setT((alt) => ({ ...alt, ...teil }));
  const art = arten.find((a) => a.key === t.lohnart);
  const { werte, fehler } = bezugLesen(t, art, KEINE_FRAGEN);
  const pruefung = useSubmitCheck(fehler);
  const satz = satzVorgabe(art, person);
  function absenden(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!pruefung.check()) return;
    const { lohnart, bezeichnung, menge, satz: jeStunde, betrag, unpfaendbar } = werte;
    onNeu({ lohnart, bezeichnung, menge, satz: jeStunde, betrag, unpfaendbar });
    onClose();
  }
  return (
    <FormDialog open title="Bezug oder Abzug nachtragen" onClose={onClose}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field label="Lohnart" hint={art?.hilfe ?? art?.grundlage} error={pruefung.error("lohnart")}>
          {(control) => (
            <Select {...control} value={t.lohnart || null} groups={lohnartGruppen(arten, person, t.lohnart)} onChange={(lohnart) => set({ lohnart })} />
          )}
        </Field>
        {art?.stunden ? (
          <div className="form-row cols-2">
            <Field label="Stunden" error={pruefung.error("menge")}>
              {(control) => <input {...control} value={t.menge} onChange={(e) => set({ menge: e.target.value })} inputMode="decimal" autoComplete="off" />}
            </Field>
            <Field label="Satz je Stunde in Euro" hint={satz === null ? "Laut Vertrag" : `Leer lassen für ${formatEuro(satz)}`} error={pruefung.error("satz")}>
              {(control) => <input {...control} value={t.satz} onChange={(e) => set({ satz: e.target.value })} inputMode="decimal" autoComplete="off" />}
            </Field>
          </div>
        ) : (
          <Field label="Betrag in Euro" error={pruefung.error("betrag")}>
            {(control) => <input {...control} value={t.betrag} onChange={(e) => set({ betrag: e.target.value })} inputMode="decimal" placeholder="0,00" />}
          </Field>
        )}
        <Field label="Bezeichnung auf der Abrechnung (optional)">
          {(control) => (
            <input
              {...control}
              value={t.bezeichnung}
              onChange={(e) => set({ bezeichnung: e.target.value })}
              maxLength={100}
              placeholder={art?.name ?? ""}
              autoComplete="off"
            />
          )}
        </Field>
        <UnpfaendbarFeld art={art} gepfaendet={person.gepfaendet} wert={t.unpfaendbar} onChange={(unpfaendbar) => set({ unpfaendbar })} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            Hinzufügen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
