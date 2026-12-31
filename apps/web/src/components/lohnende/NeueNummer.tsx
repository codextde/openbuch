import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveNeueNummerFn } from "../../server/functions/lohn-ende.ts";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Unternehmensnummer für die Zeit nach der Insolvenz (docs/lohn-ende.md) */
export function NeueNummer({ id, bisher }: { id: string; bisher: string }) {
  const router = useRouter();
  const speichern = useServerFn(saveNeueNummerFn);
  const { busy, notice, run } = useAction();
  const [nummer, setNummer] = useState(bisher);
  const pruefung = useSubmitCheck(
    { nummer: /^(\d{15})?$/.test(nummer.trim()) ? null : "Trag die 15 Ziffern der neuen Unternehmensnummer ein." },
    { feldregeln: true },
  );
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({ data: { id, unternehmensnummer: nummer } });
      await router.invalidate({ sync: true });
    }, "Die Nummer ist gespeichert.");
  }
  return (
    <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
      <Field
        label="Neue Unternehmensnummer (wenn der Betrieb weiterläuft)"
        hint="Aus dem Schreiben der Berufsgenossenschaft. Die alte bleibt unter Einstellungen › Lohn für die Zeit davor"
        error={pruefung.error("nummer")}
      >
        {(control) => (
          <input
            {...control}
            className="mono"
            value={nummer}
            onChange={(e) => setNummer(e.target.value)}
            inputMode="numeric"
            maxLength={15}
            autoComplete="off"
          />
        )}
      </Field>
      <div className="actions">
        <button type="submit" className="btn btn-sm" disabled={busy || nummer.trim() === bisher}>
          Nummer speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
