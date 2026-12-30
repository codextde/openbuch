import { AKTE_ARTEN } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import type { Notice } from "../../lib/use-action.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { endgueltigLoeschenFn } from "../../server/functions/personalakte.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { type Dokument, titelVon } from "./akte.ts";

/** Endgültig löschen, mit Grund, solange die Aufbewahrung läuft; ob es geht, entscheidet der Server */
export function LoeschenDialog({ d, heute, onClose, onFertig }: { d: Dokument; heute: string; onClose: () => void; onFertig: (n: Notice) => void }) {
  const router = useRouter();
  const loeschen = useServerFn(endgueltigLoeschenFn);
  const { busy, notice, run } = useAction();
  const [grund, setGrund] = useState("");
  const laeuft = d.frist.bis === null || d.frist.bis >= heute;
  const pruefung = useSubmitCheck({ grund: laeuft && grund.trim().length < 3 ? "Nenn den Grund, etwa „falsche Person“." : null });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await loeschen({ data: { id: d.id!, grund } });
      await router.invalidate({ sync: true });
      onFertig({ tone: "ok", text: `${AKTE_ARTEN[d.art].label} von ${d.name} gelöscht.`, fokus: true });
      onClose();
    });
  }
  return (
    <FormDialog open title={`${titelVon(d)} endgültig löschen?`} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <p style={{ margin: 0 }}>
          OpenBuch entfernt die Datei von {d.name}. In älteren Backups bleibt sie, bis diese ablaufen; dass es sie gab und wer sie gelöscht hat, steht weiter im
          Änderungsprotokoll.
        </p>
        {laeuft && (
          <>
            <p className="small" style={{ margin: 0 }}>
              Die Aufbewahrung läuft noch. {d.frist.grund} Löschen geht jetzt nur für eine falsche Datei in den ersten 30 Tagen.
            </p>
            <Field label="Grund" error={pruefung.error("grund")}>
              {(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={200} autoComplete="off" />}
            </Field>
          </>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy}>
            Endgültig löschen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
