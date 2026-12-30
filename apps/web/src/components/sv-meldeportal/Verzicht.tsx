import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { verzichtenFn, verzichtZuruecknehmenFn } from "../../server/functions/sv-meldungen.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Eine Meldung mit Grund auslassen, etwa weil das bisherige Programm sie abgegeben hat */
export function VerzichtKnopf({ gegenstand, titel }: { gegenstand: string; titel: string }) {
  const router = useRouter();
  const verzichten = useServerFn(verzichtenFn);
  const { busy, notice, run } = useAction();
  const [offen, setOffen] = useState(false);
  const [grund, setGrund] = useState("");
  function absenden(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await verzichten({ data: { gegenstand, grund } });
      await router.invalidate({ sync: true });
      setOffen(false);
    });
  }
  return (
    <>
      <button type="button" className="btn" onClick={() => setOffen(true)}>
        Nicht nötig
      </button>
      <FormDialog open={offen} title={`Nicht nötig: ${titel}`} onClose={() => setOffen(false)} gesperrt={busy}>
        <form noValidate onSubmit={nachPruefung(absenden)}>
          <p style={{ margin: 0 }}>Die Frist verschwindet dann aus der Liste und den Erinnerungen. Der Grund bleibt im Verlauf stehen.</p>
          <Field label="Grund" hint="Etwa: Hat das bisherige Programm gemeldet">
            {(control) => <input {...control} value={grund} minLength={3} maxLength={500} onChange={(e) => setGrund(e.target.value)} required />}
          </Field>
          <NoticeBanner notice={notice} />
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setOffen(false)}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Als nicht nötig vermerken
            </button>
          </div>
        </form>
      </FormDialog>
    </>
  );
}

/** Der Vermerk „nicht nötig“ mit Grund und Rücknahme */
export function VerzichtZeile({ verzicht }: { verzicht: { id: string; datum: string; grund: string } }) {
  const router = useRouter();
  const zuruecknehmen = useServerFn(verzichtZuruecknehmenFn);
  const { busy, notice, run } = useAction();
  return (
    <div className="stack" style={{ gap: 8 }}>
      <p style={{ margin: 0 }}>
        Am {formatDate(verzicht.datum)} als nicht nötig vermerkt: {verzicht.grund}
      </p>
      <div className="actions">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await zuruecknehmen({ data: { id: verzicht.id } });
              await router.invalidate({ sync: true });
            })
          }
        >
          Doch abgeben
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </div>
  );
}
