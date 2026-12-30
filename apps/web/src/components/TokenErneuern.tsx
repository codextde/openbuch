import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { formatDate } from "../lib/format.ts";
import { useHeute } from "../lib/heute.ts";
import { useAction } from "../lib/use-action.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { copyMcpTokenFn, renewMcpTokenFn } from "../server/functions/token-laufzeit.ts";
import { Field } from "./Field.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { GUELTIG_START, gueltigkeitEingabe, gueltigkeitFehler, TokenGueltigkeit } from "./TokenGueltigkeit.tsx";

export interface NeuesTokenAnzeige {
  name: string;
  token: string;
  scopes: string[];
}

/** Ein Token verlängern (dasselbe Geheimnis, neues Ende) oder kopieren (neues Geheimnis, dieselben Rechte) */
export function TokenErneuern({
  token,
  art,
  onClose,
  onKopiert,
}: {
  token: { id: string; name: string; expiresAt: Date | string };
  art: "verlaengern" | "kopieren";
  onClose: (meldung?: string) => void;
  onKopiert: (neu: NeuesTokenAnzeige) => void;
}) {
  const router = useRouter();
  const verlaengern = useServerFn(renewMcpTokenFn);
  const kopieren = useServerFn(copyMcpTokenFn);
  const heute = useHeute();
  const kopie = art === "kopieren";
  const [name, setName] = useState(token.name);
  const [gueltig, setGueltig] = useState({ ...GUELTIG_START, wahl: "365" });
  const { busy, notice, run } = useAction();
  const { form, error, check } = useSubmitCheck({
    name: kopie && name.trim() === "" ? "Name fehlt." : null,
    until: gueltigkeitFehler(gueltig, heute),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      const eingabe = { id: token.id, ...gueltigkeitEingabe(gueltig) };
      if (kopie) {
        const neu = await kopieren({ data: { ...eingabe, name: name.trim() } });
        onKopiert({ name: name.trim(), ...neu });
        await router.invalidate();
        onClose();
        return;
      }
      const { expiresAt } = await verlaengern({ data: eingabe });
      await router.invalidate();
      onClose(`„${token.name}“ gilt jetzt bis ${formatDate(expiresAt)}.`);
    });
  }

  return (
    <FormDialog open title={kopie ? "Token kopieren" : `„${token.name}“ verlängern`} onClose={() => onClose()} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} aria-label={kopie ? "Token kopieren" : "Token verlängern"} noValidate>
        <p style={{ marginBottom: 0 }}>
          {kopie
            ? "Die Kopie ist ein neues Token mit denselben Rechten. Das bisherige gilt weiter, bis es abläuft oder du es widerrufst."
            : `Das Werkzeug behält sein Token, nur das Ende ändert sich. Bisher ist es ${formatDate(token.expiresAt)}.`}
        </p>
        {kopie && (
          <Field label="Name" error={error("name")}>
            {(control) => <input {...control} required maxLength={80} value={name} disabled={busy} onChange={(e) => setName(e.currentTarget.value)} />}
          </Field>
        )}
        <TokenGueltigkeit value={gueltig} error={error("until")} busy={busy} onChange={setGueltig} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={() => onClose()} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {kopie ? "Kopie anlegen" : "Verlängern"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
