import { useRouter } from "@tanstack/react-router";
import type { FormEvent, ReactNode } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";

/** Ein kurzes Formular im Dialog: speichern, neu laden, schließen */
export function Kurzformular({
  titel,
  aktion,
  gefahr = false,
  arbeit,
  pruefe,
  onClose,
  children,
}: {
  titel: string;
  aktion: string;
  gefahr?: boolean;
  arbeit: () => Promise<unknown>;
  pruefe: () => boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const absenden = async (event: FormEvent) => {
    event.preventDefault();
    if (!pruefe() || !(await run(arbeit))) return;
    await router.invalidate();
    onClose();
  };
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form noValidate onSubmit={absenden}>
        <fieldset className="fieldset-plain stack" disabled={busy}>
          {children}
          <NoticeBanner notice={notice} />
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className={`btn ${gefahr ? "btn-destructive" : "btn-primary"}`} disabled={busy}>
            {busy ? "Einen Moment …" : aktion}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
