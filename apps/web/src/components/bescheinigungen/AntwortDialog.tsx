import { EAU_ANTWORTEN, type EauAntwort } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveKrankmeldungFn } from "../../server/functions/krankmeldungen.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import type { Krankheit } from "./typen.ts";

const MIT_ZEIT: readonly EauAntwort[] = ["da", "papier"];

/** Hält fest, was die Krankenkasse geantwortet hat, mit der Zeit und auf Wunsch der Datei */
export function AntwortDialog({ stand, onClose }: { stand: Krankheit; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveKrankmeldungFn);
  const { busy, notice, run } = useAction();
  const { abwesenheit: a, person, eau, heute } = stand;
  const [antwort, setAntwort] = useState<EauAntwort>(person.privat ? "papier" : "da");
  const [am, setAm] = useState(heute);
  const [von, setVon] = useState((eau.stand === "da" && eau.offenAb) || a.bescheinigungAb || a.von);
  const [bis, setBis] = useState(a.bis ?? "");
  const mitZeit = MIT_ZEIT.includes(antwort);
  const pruefung = useSubmitCheck({
    am: !am ? "Trag den Tag ein." : am > heute ? "Der Tag liegt in der Zukunft." : null,
    von: mitZeit && !von ? "Trag den ersten Tag ein." : null,
    bis: !mitZeit ? null : !bis ? "Trag den letzten Tag ein." : bis < von ? "Der letzte Tag liegt vor dem ersten." : null,
  });
  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pruefung.check()) return;
    const form = new FormData(event.currentTarget);
    for (const [key, wert] of Object.entries({ abwesenheitId: a.id, antwort, am, von: mitZeit ? von : "", bis: mitZeit ? bis : "" })) form.set(key, wert);
    void run(async () => {
      await speichern({ data: form });
      await router.invalidate({ sync: true });
      onClose();
    });
  }
  return (
    <FormDialog open title="Krankmeldung eintragen" onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field label="Antwort" hint={EAU_ANTWORTEN[antwort].hilfe}>
          {(control) => (
            <select {...control} value={antwort} onChange={(e) => setAntwort(e.target.value as EauAntwort)}>
              {(Object.keys(EAU_ANTWORTEN) as EauAntwort[]).map((key) => (
                <option key={key} value={key}>
                  {EAU_ANTWORTEN[key].label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={antwort === "angefragt" ? "Angefragt am" : "Eingegangen am"} error={pruefung.error("am")}>
          {(control) => <DatumFeld {...control} value={am} max={heute} onChange={setAm} required />}
        </Field>
        {mitZeit && (
          <div className="form-row cols-2">
            <Field label="Krankgeschrieben von" error={pruefung.error("von")}>
              {(control) => <DatumFeld {...control} value={von} onChange={setVon} required />}
            </Field>
            <Field label="bis" error={pruefung.error("bis")}>
              {(control) => <DatumFeld {...control} value={bis} min={von} onChange={setBis} required />}
            </Field>
          </div>
        )}
        <Field label="Datei (optional)" hint="Etwa das Protokoll aus dem SV-Meldeportal. Sie kommt in die Personalakte">
          {(control) => <FilePicker {...control} name="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" disabled={busy} />}
        </Field>
        <Field label="Notiz (optional)" hint="Keine Diagnose: Die geht die Firma nichts an">
          {(control) => <input {...control} name="notiz" maxLength={200} autoComplete="off" />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
