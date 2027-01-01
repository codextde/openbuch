import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AuthKarte } from "../../components/AuthKarte.tsx";
import { errorMessage } from "../../lib/format.ts";
import { entscheideAppFn, getAppAnfrage } from "../../server/functions/openbuch-app.ts";
import { wasFehlt, wasGeht } from "./rechte-texte.ts";

type Anfrage = Record<string, string>;
type Ansicht = Extract<Awaited<ReturnType<typeof getAppAnfrage>>, { kind: "ok" }>;

const PARAMETER = ["response_type", "client_id", "redirect_uri", "state", "scope", "code_challenge", "code_challenge_method", "geraet"];

/** Anmeldung mit Rückkehr auf diese Seite samt unveränderter Anfrage */
const zurAnmeldung = () => `/login?weiter=${encodeURIComponent(window.location.pathname + window.location.search)}`;

/**
 * /oauth/autorisieren, wenn die OpenBuch-App fragt: Jede Person verbindet hier ihr eigenes Gerät. Die Anfrage kommt wie dort roh aus der
 * Adresse des Browsers, damit `state` unverändert zurückgeht.
 */
export function AppZustimmung({ angemeldet, ohneFirma }: { angemeldet: boolean; ohneFirma: boolean }) {
  const [anfrage, setAnfrage] = useState<Anfrage>({});
  const [ansicht, setAnsicht] = useState<Ansicht | null>(null);
  const [fehler, setFehler] = useState<string | null>(ohneFirma ? "Mit deinem Zugang kommst du in diese Firma nicht hinein." : null);
  const [busy, setBusy] = useState(false);
  const [zurApp, setZurApp] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: nur einmal beim Öffnen prüfen
  useEffect(() => {
    if (ohneFirma) return;
    if (!angemeldet) return window.location.replace(zurAnmeldung());
    const roh = new URLSearchParams(window.location.search);
    const daten = Object.fromEntries(PARAMETER.flatMap((name) => (roh.has(name) ? [[name, roh.get(name)!]] : [])));
    setAnfrage(daten);
    getAppAnfrage({ data: daten })
      .then((ergebnis) => {
        if (ergebnis.kind === "ok") setAnsicht(ergebnis);
        else if (ergebnis.kind === "zurueck") oeffneApp(ergebnis.text);
        else setFehler(ergebnis.text);
      })
      .catch((e: unknown) => setFehler(errorMessage(e)));
  }, []);

  function oeffneApp(url: string) {
    setZurApp(url);
    window.location.assign(url);
  }

  async function erneutAnmelden() {
    setBusy(true);
    // Erst hier laden: der Auth-Client bringt den Passkey-Code mit
    const { authClient } = await import("../../lib/auth-client.ts");
    await authClient.signOut();
    window.location.assign(zurAnmeldung());
  }

  async function entscheide(zulassen: boolean) {
    setBusy(true);
    setFehler(null);
    try {
      oeffneApp((await entscheideAppFn({ data: { ...anfrage, zulassen } })).url);
    } catch (e) {
      setFehler(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <AuthKarte titel="Handy verbinden">
      {zurApp ? (
        <ZurueckZurApp url={zurApp} />
      ) : ansicht ? (
        <Frage ansicht={ansicht} busy={busy} onEntscheiden={entscheide} onAnmelden={erneutAnmelden} />
      ) : (
        !fehler && <p className="muted">Anfrage wird geprüft …</p>
      )}
      {fehler && (
        <p className="field-error" role="alert">
          {fehler}
        </p>
      )}
      {!ansicht && fehler && (
        <div className="actions">
          <Link to="/" className="btn">
            Zur Übersicht
          </Link>
        </div>
      )}
    </AuthKarte>
  );
}

/** Der Browser fragt beim Wechsel in die App manchmal nach; dann steht hier noch einmal der Weg dorthin */
function ZurueckZurApp({ url }: { url: string }) {
  return (
    <>
      <p role="status">Weiter geht es in der App. Diese Seite kannst du schließen.</p>
      <div className="actions">
        <a href={url} className="btn btn-primary">
          OpenBuch-App öffnen
        </a>
      </div>
    </>
  );
}

function Frage({
  ansicht: { geraet, firma, person, rechte, bereit, inApp },
  busy,
  onEntscheiden,
  onAnmelden,
}: {
  ansicht: Ansicht;
  busy: boolean;
  onEntscheiden: (zulassen: boolean) => Promise<void>;
  onAnmelden: () => Promise<void>;
}) {
  const fehlt = wasFehlt(rechte);
  return (
    <>
      <p>
        <strong style={{ overflowWrap: "anywhere" }}>{geraet}</strong> möchte sich mit {firma ? `„${firma}“` : "OpenBuch"} verbinden, mit deinem Zugang (
        {person}
        ).
      </p>
      <p style={{ margin: 0 }}>In der App kannst du dann:</p>
      <ul>
        {wasGeht(rechte).map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      {fehlt && <p className="small muted">{`${fehlt} Rechte vergibt ein Inhaber.`}</p>}
      <p>
        <strong>Nur verbinden, wenn du das gerade selbst auf deinem Handy gestartet hast.</strong> Trennen kannst du das Gerät jederzeit unter „Am Handy“.
      </p>
      {!bereit && <p>{inApp ? "Ein weiteres Gerät verbindest du im Browser, nicht in der App." : "Melde dich dafür bitte noch einmal an."}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={() => void onEntscheiden(false)} disabled={busy}>
          Ablehnen
        </button>
        {bereit && (
          <button type="button" className="btn btn-primary" onClick={() => void onEntscheiden(true)} disabled={busy}>
            Verbinden
          </button>
        )}
        {!bereit && !inApp && (
          <button type="button" className="btn btn-primary" onClick={() => void onAnmelden()} disabled={busy}>
            Erneut anmelden
          </button>
        )}
      </div>
    </>
  );
}
