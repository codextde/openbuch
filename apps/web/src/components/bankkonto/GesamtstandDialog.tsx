import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { saveGesamtstandFn } from "../../server/functions/bankwechsel.ts";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Welche Konten in „Alle Konten“ und in der Summe auf der Übersicht stecken; ohne Haken gibt es keine Summe */
export function GesamtstandDialog({ konten, onClose }: { konten: readonly { id: string; name: string; inSumme: boolean }[]; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveGesamtstandFn);
  const { busy, notice, run } = useAction();
  const [ids, setIds] = useState(() => new Set(konten.filter((k) => k.inSumme).map((k) => k.id)));
  const umschalten = (id: string) => setIds((bisher) => (bisher.has(id) ? new Set([...bisher].filter((x) => x !== id)) : new Set([...bisher, id])));
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await speichern({ data: [...ids] });
      await router.invalidate({ sync: true });
    }).then((gut) => gut && onClose());
  }
  return (
    <FormDialog open title="Gesamtstand" onClose={onClose} gesperrt={busy}>
      <form noValidate onSubmit={onSubmit} aria-label="Gesamtstand">
        <p className="small muted" style={{ margin: 0 }}>
          Diese Konten zählen in der Summe unter „Alle Konten“ und auf der Übersicht. Ohne Haken zeigt OpenBuch keine Summe.
        </p>
        <div className="stack" style={{ gap: 8 }}>
          {konten.map((k) => (
            <label key={k.id} className="checkbox">
              <input type="checkbox" checked={ids.has(k.id)} onChange={() => umschalten(k.id)} />
              {k.name}
            </label>
          ))}
        </div>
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
