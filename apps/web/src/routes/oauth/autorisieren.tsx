import { tabTitel } from "../../lib/tab-titel.ts";
import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { AppRechte, type AppWahl, wahlFehler, wahlVorgabe } from "../../components/AppRechte.tsx";
import { AuthKarte } from "../../components/AuthKarte.tsx";
import { errorMessage } from "../../lib/format.ts";
import { APP_CLIENT_ID } from "../../openbuch/app/vertrag.ts";
import { AppZustimmung } from "../../openbuch/app/Zustimmung.tsx";
import { decideOAuthConsent, getOAuthAvailable, getOAuthConsent } from "../../server/functions/oauth.ts";
import { getAuthState } from "../../server/functions/setup.ts";
import type { OAuthExtraScope } from "../../server/modules/mcp/index.ts";
import { NEVER_FRAMED_HEADERS } from "../../server/security-headers.ts";

type Anfrage = Record<string, string>;
type Ansicht = Extract<Awaited<ReturnType<typeof getOAuthConsent>>, { kind: "ok" }>;

const PARAMETER = ["response_type", "client_id", "redirect_uri", "state", "scope", "code_challenge", "code_challenge_method", "resource"];

/**
 * Zustimmung zu einer OAuth-Verbindung (#96), etwa einem Connector in claude.ai. Die Parameter kommen roh aus der Adresse
 * des Browsers: Der Router würde Werte, die wie JSON aussehen, umwandeln, und state muss unverändert zurück.
 */
export const Route = createFileRoute("/oauth/autorisieren")({
  beforeLoad: async ({ location }) => {
    const state = await getAuthState();
    if (!state.initialized) throw redirect({ to: "/setup" });
    // Die OpenBuch-App hat ihren eigenen Schalter und fragt jede Person, nicht nur den Inhaber
    if (new URLSearchParams(location.searchStr).get("client_id") === APP_CLIENT_ID) return { app: true, angemeldet: !!state.user, ohneFirma: state.ohneFirma };
    // Ausgeschaltet gibt es den OAuth-Weg nicht, auch nicht diese Seite
    if (!(await getOAuthAvailable())) throw notFound();
    return { app: false, angemeldet: !!state.user, ohneFirma: false };
  },
  head: ({ match }) => ({ meta: [{ title: tabTitel(match.context.app ? "Handy verbinden" : "KI-Assistent verbinden") }] }),
  // In keinem Rahmen (RFC 9700, 4.16), unter jeder Schreibweise der Adresse
  headers: () => NEVER_FRAMED_HEADERS,
  component: Seite,
});

function Seite() {
  const { app, angemeldet, ohneFirma } = Route.useRouteContext();
  return app ? <AppZustimmung angemeldet={angemeldet} ohneFirma={ohneFirma} /> : <ZustimmungsSeite />;
}

/** Anmeldung mit Rückkehr auf diese Seite samt unveränderter Anfrage */
const zurAnmeldung = () => `/login?weiter=${encodeURIComponent(window.location.pathname + window.location.search)}`;

function ZustimmungsSeite() {
  const { angemeldet } = Route.useRouteContext();
  const [anfrage, setAnfrage] = useState<Anfrage | null>(null);
  const [ansicht, setAnsicht] = useState<Ansicht | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Immer erst aus, auch wenn der Client das Recht in scope nennt: Er bekommt nur, was hier angehakt ist
  const [zusatz, setZusatz] = useState<readonly OAuthExtraScope[]>([]);
  /** Nur bei einer App: was sie bekommt */
  const [wahl, setWahl] = useState<AppWahl | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nur einmal beim Öffnen prüfen
  useEffect(() => {
    if (!angemeldet) {
      window.location.replace(zurAnmeldung());
      return;
    }
    const { search } = window.location;
    const roh = new URLSearchParams(search);
    const daten = Object.fromEntries(PARAMETER.flatMap((name) => (roh.has(name) ? [[name, roh.get(name)!]] : [])));
    setAnfrage(daten);
    getOAuthConsent({ data: daten })
      .then((ergebnis) => {
        if (ergebnis.kind === "zurueck") window.location.replace(ergebnis.url);
        else if (ergebnis.kind === "fehler") setError(ergebnis.message);
        else {
          setAnsicht(ergebnis);
          setWahl(ergebnis.app && wahlVorgabe(ergebnis.app));
        }
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  /** Für das Zulassen braucht es eine frische Anmeldung: abmelden und über die Anmeldung hierher zurück */
  async function erneutAnmelden() {
    setBusy(true);
    // Erst hier laden: der Auth-Client bringt den Passkey-Code mit
    const { authClient } = await import("../../lib/auth-client.ts");
    await authClient.signOut();
    window.location.assign(zurAnmeldung());
  }

  async function entscheiden(approve: boolean) {
    if (!anfrage) return;
    const fehlt = approve && wahl ? wahlFehler(wahl) : null;
    setError(fehlt);
    if (fehlt) return;
    setBusy(true);
    try {
      const { url } = await decideOAuthConsent({
        data: {
          ...anfrage,
          approve,
          extra: [...zusatz],
          app: wahl ? { ...wahl, scopes: [...wahl.scopes], finalizeSource: wahl.finalizeSource || null } : undefined,
        },
      });
      window.location.assign(url);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <AuthKarte titel={ansicht?.app ? "App verbinden" : "KI-Assistent verbinden"}>
      {ansicht && (
        <>
          <Vorstellung ansicht={ansicht} />
          <p>
            <strong>Nur zulassen, wenn du diese Verbindung gerade selbst eingerichtet hast.</strong>
          </p>
          {/* Die Wahl überlebt die erneute Anmeldung nicht, deshalb erst mit dem Knopf „Zulassen“ */}
          {ansicht.fresh && !ansicht.app && <ZusatzRechte gewaehlt={zusatz} busy={busy} onChange={setZusatz} />}
          {ansicht.app && wahl && <AppRechte app={ansicht.app} wahl={wahl} busy={busy || !ansicht.fresh} onChange={setWahl} />}
          <ul className="muted small">
            {!ansicht.app && <li>Buchen, Festschreiben, Versenden und Senden an ELSTER bleiben bei dir in Haben.</li>}
            <li>Jeder Aufruf steht unter Einstellungen › KI-Assistenten und API; dort kannst du die Verbindung jederzeit widerrufen.</li>
          </ul>
          {!ansicht.fresh && (
            <p>
              Zum Zulassen melde dich bitte erneut an; danach kommst du hierher zurück und{" "}
              {ansicht.app ? "wählst die Rechte aus" : "kannst auch Entwürfe und den Bankabruf erlauben"}.
            </p>
          )}
          <div className="actions">
            <button type="button" className="btn" onClick={() => void entscheiden(false)} disabled={busy}>
              Ablehnen
            </button>
            {ansicht.fresh ? (
              <button type="button" className="btn btn-primary" onClick={() => void entscheiden(true)} disabled={busy}>
                Zulassen
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => void erneutAnmelden()} disabled={busy}>
                Erneut anmelden
              </button>
            )}
          </div>
        </>
      )}
      {!ansicht && !error && <p className="muted">Anfrage wird geprüft …</p>}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {/* Ohne Anfrage gibt es weder Ablehnen noch Zulassen, nur den Weg zurück */}
      {!ansicht && error && (
        <div className="actions">
          <Link to="/" className="btn">
            Zur Übersicht
          </Link>
        </div>
      )}
    </AuthKarte>
  );
}

/** Wer fragt und wohin es zurückgeht. Den Namen wählt der Client meist selbst; er belegt nicht, wer dahintersteht */
function Vorstellung({ ansicht: { clientName, redirectHost, app } }: { ansicht: Ansicht }) {
  const zurueck = (
    <>
      Nach der Zustimmung geht es zurück zu <strong>{redirectHost}</strong>.
    </>
  );
  if (!app)
    return (
      <p>
        Ein KI-Assistent möchte deine Buchhaltung in Haben lesen. Er nennt sich „{clientName}“. {zurueck}
      </p>
    );
  return (
    <p>
      {app.vonHand
        ? `„${clientName}“ möchte auf deine Buchhaltung zugreifen.`
        : `Eine App möchte auf deine Buchhaltung zugreifen. Sie nennt sich „${clientName}“.`}{" "}
      {app.verbunden && "Sie ist schon verbunden; mit „Zulassen“ gelten die Rechte unten statt der bisherigen. "}
      {zurueck}
    </p>
  );
}

const ZUSATZRECHTE: readonly { scope: OAuthExtraScope; label: string; hint: string }[] = [
  { scope: "haben:entwuerfe", label: "Entwürfe für Rechnungen und Angebote anlegen", hint: "Ändern kann er nur Entwürfe, die er selbst angelegt hat." },
  {
    scope: "haben:bankabruf",
    label: "Bankabruf starten",
    hint: "Holt neue Umsätze wie „Jetzt abrufen“ unter Bank. TANs gibst du nur in Haben ein. Umsätze, die schon in Haben stehen, liest er auch ohne diesen Haken.",
  },
  {
    scope: "haben:kontakte",
    label: "Kontakte anlegen und ändern",
    hint: "Name, Anschrift, E-Mail, Telefon und USt-IdNr. Bankverbindung, Steuer und Zahlungsziel ändert er nicht.",
  },
  { scope: "haben:artikel", label: "Artikel anlegen und ändern", hint: "Bezeichnung, Einheit, Preis und Steuersatz im Katalog." },
  {
    scope: "haben:auftraege",
    label: "Aufträge vorbereiten",
    hint: "Auftragsbestätigungen zum Prüfen und Entwürfe für Lieferscheine. Festschreiben kannst nur du.",
  },
  {
    scope: "haben:belege",
    label: "Belege ergänzen",
    hint: "Kategorie, Notiz und Positionen ungebuchter Belege, dazu Links zum Hochladen neuer. Buchen kannst nur du.",
  },
  { scope: "haben:lohn", label: "Lohn lesen", hint: "Mitarbeiter mit Namen und Stand ihrer Abrechnung, keine Beträge je Person." },
];

/** Was die Verbindung über das Lesen hinaus darf, jedes Recht einzeln */
function ZusatzRechte({
  gewaehlt,
  busy,
  onChange,
}: {
  gewaehlt: readonly OAuthExtraScope[];
  busy: boolean;
  onChange: (rechte: readonly OAuthExtraScope[]) => void;
}) {
  const basisId = useId();
  return (
    <fieldset className="fieldset-plain">
      <legend className="legende-leise">Zusätzlich erlauben</legend>
      <div className="stack" style={{ gap: 12 }}>
        {ZUSATZRECHTE.map(({ scope, label, hint }) => (
          <div className="checkbox-hinted" key={scope}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={gewaehlt.includes(scope)}
                disabled={busy}
                onChange={(event) => onChange(event.target.checked ? [...gewaehlt, scope] : gewaehlt.filter((g) => g !== scope))}
                aria-describedby={`${basisId}-${scope}`}
              />
              {label}
            </label>
            <span className="field-hint" id={`${basisId}-${scope}`}>
              {hint}
            </span>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
