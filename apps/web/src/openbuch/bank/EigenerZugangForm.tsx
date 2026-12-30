import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { type Schritt, useAntwort } from "../../components/FintsSchritt.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { eigenenZugangAnlegenFn } from "../../server/functions/bankzugang.ts";

/** Anmeldename und PIN einer Person, die die Konten einer Verbindung mit ihrem eigenen Zugang abruft */
export function EigenerZugangForm({
  verbindungId,
  onSchritt,
  onAbbrechen,
}: {
  verbindungId: string;
  onSchritt: (s: Schritt) => Promise<void>;
  onAbbrechen: () => void;
}) {
  const anlegen = useServerFn(eigenenZugangAnlegenFn);
  const antwort = useAntwort(onSchritt);
  const { busy, notice, run } = useAction();
  const [benutzer, setBenutzer] = useState("");
  const [kundenId, setKundenId] = useState("");
  const [pin, setPin] = useState("");
  const { form, error, check } = useSubmitCheck({ benutzer: benutzer.trim() ? null : "Der Anmeldename fehlt.", pin: pin ? null : "Die PIN fehlt." });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !check()) return;
    void run(async () => antwort(await anlegen({ data: { verbindungId, benutzer, kundenId: kundenId.trim() || undefined, pin } })));
  }

  return (
    <form ref={form} noValidate onSubmit={onSubmit} aria-label="Eigener Zugang" autoCapitalize="off" spellCheck={false}>
      <p style={{ margin: 0 }}>Damit rufst du die Konten dieser Verbindung mit deinem eigenen Online-Banking ab. OpenBuch speichert deine PIN dabei nicht.</p>
      <Field label="Anmeldename" error={error("benutzer")} hint="Wie im Online-Banking">
        {(control) => <input {...control} value={benutzer} onChange={(e) => setBenutzer(e.target.value)} autoComplete="off" required />}
      </Field>
      <Field label="Kunden-ID (optional)" hint="Nur, wenn deine Bank sie getrennt vom Anmeldenamen nennt.">
        {(control) => <input {...control} value={kundenId} onChange={(e) => setKundenId(e.target.value)} autoComplete="off" />}
      </Field>
      <Field label="PIN" error={error("pin")}>
        {(control) => <input {...control} type="password" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="off" required />}
      </Field>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" onClick={onAbbrechen} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Warte auf die Bank …" : "Weiter"}
        </button>
      </div>
    </form>
  );
}
