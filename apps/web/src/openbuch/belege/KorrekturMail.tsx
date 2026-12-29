import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { AttachmentNames } from "../../components/AttachmentNames.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { FormUnavailable } from "../../components/SendMailUnavailable.tsx";
import { errorMessage } from "../../lib/format.ts";
import { emailFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { getKorrekturEntwurf, sendKorrekturAnfordern } from "../../server/functions/openbuch-belege.ts";

type Entwurf = Awaited<ReturnType<typeof getKorrekturEntwurf>>;

/** Den Lieferanten um eine korrigierte Rechnung bitten; der Text nennt schon, was bei der Prüfung aufgefallen ist */
export function KorrekturMail({ belegId, onClose, onGesendet }: { belegId: string; onClose: () => void; onGesendet: (text: string) => Promise<void> }) {
  const load = useServerFn(getKorrekturEntwurf);
  const send = useServerFn(sendKorrekturAnfordern);
  const [entwurf, setEntwurf] = useState<Entwurf | null>(null);
  const [mail, setMail] = useState({ to: "", subject: "", body: "", copyToMe: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    load({ data: belegId }).then(
      (e) => {
        setEntwurf(e);
        setMail({ to: e.to, subject: e.subject, body: e.body, copyToMe: e.copyPossible });
      },
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [load, belegId]);
  const pruefung = useSubmitCheck({
    to: mail.to.trim() === "" ? "Trag die E-Mail-Adresse des Lieferanten ein." : emailFehler(mail.to),
    subject: mail.subject.trim() === "" ? "Trag einen Betreff ein." : null,
    body: mail.body.trim() === "" ? "Trag den Text der E-Mail ein." : null,
  });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    setBusy(true);
    setError(null);
    try {
      const ergebnis = await send({ data: { id: belegId, mail: { ...mail, to: mail.to.trim() } } });
      if (ergebnis.ok) await onGesendet(`Korrektur bei ${mail.to.trim()} angefordert.`);
      else setError(`${ergebnis.unresolved ? "Ungeklärt" : "Nicht gesendet"}: ${ergebnis.error}`);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  }

  return (
    <FormDialog open title="Korrektur anfordern" onClose={onClose} gesperrt={busy}>
      {entwurf?.configured ? (
        <form ref={pruefung.form} className="stack" onSubmit={onSubmit} noValidate>
          <Field label="An" error={pruefung.error("to")}>
            {(control) => (
              <input {...control} type="email" autoComplete="off" value={mail.to} onChange={(e) => setMail({ ...mail, to: e.target.value })} required />
            )}
          </Field>
          <Field label="Betreff" error={pruefung.error("subject")}>
            {(control) => <input {...control} value={mail.subject} maxLength={300} onChange={(e) => setMail({ ...mail, subject: e.target.value })} required />}
          </Field>
          <Field label="Text" error={pruefung.error("body")}>
            {(control) => (
              <textarea {...control} rows={12} value={mail.body} maxLength={5000} onChange={(e) => setMail({ ...mail, body: e.target.value })} required />
            )}
          </Field>
          <AttachmentNames names={entwurf.attachments} />
          {entwurf.copyPossible && (
            <label className="checkbox">
              <input type="checkbox" checked={mail.copyToMe} onChange={(e) => setMail({ ...mail, copyToMe: e.target.checked })} />
              Blindkopie an mich
            </label>
          )}
          {error && (
            <div className="banner banner-danger" role="alert" style={{ overflowWrap: "anywhere" }}>
              {error}
            </div>
          )}
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={onClose}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Sendet …" : "Jetzt senden"}
            </button>
          </div>
        </form>
      ) : (
        <div className="form-dialog-message">
          <FormUnavailable loading={!entwurf} error={error} onCancel={onClose} />
        </div>
      )}
    </FormDialog>
  );
}
