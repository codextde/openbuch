import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AuthKarte, ZurAnmeldung } from "../components/AuthKarte.tsx";
import { errorMessage } from "../lib/format.ts";
import { tabTitel } from "../lib/tab-titel.ts";
import { checkKontoLink, redeemKontoLink } from "../server/functions/konto-oeffentlich.ts";

/** Links aus den E-Mails zum eigenen Zugang. Erst der Knopf ändert etwas: Mancher Virenscanner öffnet jeden Link */
export const Route = createFileRoute("/konto-link/$token")({
  loader: ({ params }) => checkKontoLink({ data: params.token }),
  head: () => ({ meta: [{ title: tabTitel("E-Mail-Adresse") }] }),
  component: KontoLink,
});

const TEXTE = {
  email: {
    titel: "Neue Anmeldeadresse",
    text: (email: string) => `Ab jetzt meldest du dich mit ${email} an. Alle Sitzungen enden dabei.`,
    knopf: "Adresse bestätigen",
    fertig: "Adresse bestätigt",
    danach: "Melde dich mit der neuen Adresse an.",
  },
  zweitadresse: {
    titel: "Zweite Adresse",
    text: (email: string) => `${email} bekommt künftig Sicherheitshinweise und Links für ein neues Passwort.`,
    knopf: "Adresse bestätigen",
    fertig: "Adresse bestätigt",
    danach: "Du kannst die Seite schließen.",
  },
  "email-zurueck": {
    titel: "Das warst nicht du?",
    text: (email: string) =>
      `Du meldest dich weiter mit ${email} an, die neue Adresse gilt nicht. Alle Sitzungen enden, und du setzt gleich ein neues Passwort.`,
    knopf: "Änderung zurücknehmen",
    fertig: "Änderung zurückgenommen",
    danach: "Prüf nach der Anmeldung deine Passkeys und entferne fremde.",
  },
} as const;

function KontoLink() {
  const link = Route.useLoaderData();
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const einloesen = useServerFn(redeemKontoLink);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [fertig, setFertig] = useState(false);

  if (!link)
    return (
      <AuthKarte titel="Link ungültig">
        <p className="muted">Der Link ist abgelaufen oder schon benutzt. Fordere in den Einstellungen einen neuen an.</p>
        <ZurAnmeldung />
      </AuthKarte>
    );
  const texte = TEXTE[link.art];

  async function onClick() {
    setBusy(true);
    setFehler(null);
    try {
      const ergebnis = await einloesen({ data: token });
      if ("fehler" in ergebnis) setFehler(ergebnis.fehler);
      else if (ergebnis.passwortLink) await navigate({ to: "/passwort-neu/$token", params: { token: ergebnis.passwortLink } });
      else setFertig(true);
    } catch (e) {
      setFehler(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (fertig)
    return (
      <AuthKarte titel={texte.fertig} fokus>
        <p className="muted">{texte.danach}</p>
        <ZurAnmeldung />
      </AuthKarte>
    );
  return (
    <AuthKarte titel={texte.titel}>
      <p className="muted">{texte.text(link.email)}</p>
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={onClick} disabled={busy}>
          {texte.knopf}
        </button>
      </div>
      {fehler && (
        <p className="field-error" role="alert">
          {fehler}
        </p>
      )}
    </AuthKarte>
  );
}
