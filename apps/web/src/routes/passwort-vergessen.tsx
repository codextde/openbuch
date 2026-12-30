import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { AuthKarte, ZurAnmeldung } from "../components/AuthKarte.tsx";
import { Field } from "../components/Field.tsx";
import { errorMessage } from "../lib/format.ts";
import { tabTitel } from "../lib/tab-titel.ts";
import { emailFehler, useSubmitCheck } from "../lib/use-submit-check.ts";
import { canResetPassword, requestPasswordFn } from "../server/functions/konto-oeffentlich.ts";

/** „Passwort vergessen?“: Link für ein neues Passwort per E-Mail; ob es den Zugang gibt, sagt die Seite nicht */
export const Route = createFileRoute("/passwort-vergessen")({
  loader: async () => ({ moeglich: await canResetPassword() }),
  head: () => ({ meta: [{ title: tabTitel("Passwort vergessen") }] }),
  component: PasswortVergessen,
});

function PasswortVergessen() {
  const { moeglich } = Route.useLoaderData();
  const anfordern = useServerFn(requestPasswordFn);
  const [email, setEmail] = useState("");
  const [gesendet, setGesendet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const { form, error, check } = useSubmitCheck({ email: email.trim() === "" ? "Gib deine E-Mail-Adresse ein." : emailFehler(email) });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    setBusy(true);
    setFehler(null);
    try {
      const { ok } = await anfordern({ data: { email: email.trim() } });
      if (ok) setGesendet(true);
      else setFehler("Zu viele Versuche. Warte eine Stunde und versuche es dann noch einmal.");
    } catch (e) {
      setFehler(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!moeglich)
    return (
      <AuthKarte titel="Passwort vergessen">
        <p className="muted">Diese Installation kann keine E-Mails senden. Bitte einen Inhaber um einen Link für ein neues Passwort.</p>
        <ZurAnmeldung />
      </AuthKarte>
    );
  if (gesendet)
    return (
      <AuthKarte titel="Schau in dein Postfach" fokus>
        <p className="muted">
          Gibt es zu <strong style={{ overflowWrap: "anywhere" }}>{email.trim()}</strong> einen Zugang, ist eine E-Mail mit einem Link unterwegs. Er gilt 30
          Minuten.
        </p>
        <p className="muted">Kommt nichts an, sieh im Spam-Ordner nach, melde dich mit einem Passkey an oder bitte einen Inhaber um einen Link.</p>
        <ZurAnmeldung />
      </AuthKarte>
    );
  return (
    <AuthKarte titel="Passwort vergessen">
      <form ref={form} className="stack" onSubmit={onSubmit} noValidate>
        <p className="muted">Du bekommst einen Link, mit dem du ein neues Passwort setzt.</p>
        <Field label="E-Mail" error={error("email")}>
          {(control) => (
            <input {...control} name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" autoFocus />
          )}
        </Field>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Link senden
        </button>
        <Link to="/login" className="btn btn-ghost">
          Zurück zur Anmeldung
        </Link>
      </form>
      {fehler && (
        <p className="field-error" role="alert">
          {fehler}
        </p>
      )}
    </AuthKarte>
  );
}
