import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { errorMessage } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { connectBelegcloud, disconnectBelegcloud, type getBelegordner, listCloudordner, type removeBelegordner } from "../../server/functions/belegordner.ts";
import { AnmeldeFelder } from "../anmeldung/AnmeldeFelder.tsx";
import { QUELLCODE } from "../Herkunft.tsx";

type Clouds = Awaited<ReturnType<typeof getBelegordner>>["clouds"];
export const CLOUDARTEN = ["onedrive", "googledrive", "dropbox"] as const;
export type Cloudart = (typeof CLOUDARTEN)[number];
export const istCloud = (art: string): art is Cloudart => CLOUDARTEN.some((a) => a === art);

/** Was nach dem Abmelden beim Anbieter noch offen ist; leer: nichts */
export function trennungText({ name, bei }: Clouds[Cloudart], trennung: Awaited<ReturnType<typeof removeBelegordner>>): string {
  if (!trennung || trennung.widerrufen) return "";
  return trennung.geteilt
    ? `OpenBuch ist von ${name} abgemeldet. Bei Google bleibt der Zugriff bestehen, denn dein Postfach für E-Mails nutzt dieselbe App.`
    : `OpenBuch ist von ${name} abgemeldet. Entzieh OpenBuch den Zugriff auch in deinem ${bei}-Konto.`;
}

const DOKU = `${QUELLCODE}/blob/main/docs/belegordner.md#cloud`;

/** Eigene App beim Anbieter eintragen und sich dort anmelden; danach leitet er auf diese Seite zurück */
export function CloudAnmeldung({ art, clouds }: { art: Cloudart; clouds: Clouds }) {
  const verbinden = useServerFn(connectBelegcloud);
  const { busy, notice, run } = useAction();
  const stand = clouds[art];
  const Schritte = SCHRITTE[art];
  return (
    <div className="stack">
      {(stand.letzterFehler || stand.entzogen) && (
        <div className="banner banner-danger" role="alert">
          <span>{stand.letzterFehler || `${stand.bei} hat den Zugriff auf ${stand.konto} beendet. Melde dich neu an, dann holt OpenBuch weiter Belege.`}</span>
        </div>
      )}
      <NoticeBanner notice={notice} />
      <p className="small muted" style={{ margin: 0 }}>
        Du legst bei {stand.bei} einmal eine eigene App an. So geht der Zugriff nur an deine Installation.{" "}
        <NewTabLink href={DOKU}>Einrichtung und Umfang des Zugriffs</NewTabLink>
      </p>
      <AnmeldeFelder
        stand={stand}
        redirectUrl={clouds.redirectUrl}
        knopf={`Bei ${stand.bei} anmelden`}
        mitVerzeichnis={art === "onedrive"}
        {...(art === "dropbox" ? { namen: { id: "App key", schluessel: "App secret" } } : {})}
        busy={busy}
        onAnmelden={(angaben) =>
          void run(async () => {
            const { url } = await verbinden({ data: { art, ...angaben } });
            window.location.assign(url);
          })
        }
      >
        <Schritte />
      </AnmeldeFelder>
    </div>
  );
}

interface Wahl {
  id: string;
  name: string;
}

/** Unterordner öffnen heißt ihn wählen: Überwacht wird, wo man gerade steht */
export function CloudOrdnerwahl({
  art,
  clouds,
  adresse,
  pfad,
  onChange,
  abmelden,
  onAbgemeldet,
  fehler,
}: {
  art: Cloudart;
  clouds: Clouds;
  adresse: string;
  pfad: string;
  onChange: (wahl: { adresse: string; pfad: string }) => void;
  /** Nur solange noch kein Ordner das Konto nutzt */
  abmelden: boolean;
  /** Mit dem, was beim Anbieter noch offen ist */
  onAbgemeldet: (text: string) => void;
  fehler: string | undefined;
}) {
  const router = useRouter();
  const laden = useServerFn(listCloudordner);
  const trennen = useServerFn(disconnectBelegcloud);
  const { busy, notice, run } = useAction();
  // Beim Bearbeiten steht nur der Pfad fest; erst „Anderen Ordner wählen“ beginnt oben
  const [weg, setWeg] = useState<Wahl[] | null>(adresse ? null : []);
  const [stand, setStand] = useState<{ ordner: Wahl[]; fehler: string } | null>(null);
  const hier = weg?.at(-1)?.id ?? null;
  const offen = weg !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `laden` ist bei jedem Zeichnen neu
  useEffect(() => {
    if (!offen) return;
    const abbruch = new AbortController();
    setStand(null);
    laden({ data: { art, eltern: hier }, signal: abbruch.signal }).then(
      (ordner) => abbruch.signal.aborted || setStand({ ordner, fehler: "" }),
      (error: unknown) => abbruch.signal.aborted || setStand({ ordner: [], fehler: errorMessage(error) }),
    );
    return () => abbruch.abort();
  }, [art, hier, offen]);
  const gehe = (neu: Wahl[]) => {
    setWeg(neu);
    onChange({ adresse: neu.at(-1)?.id ?? "", pfad: neu.map((o) => o.name).join(" / ") });
  };
  const oben = art === "dropbox" ? "Der Ordner deiner App" : "Noch keiner gewählt";
  const ort = offen ? weg.map((o) => o.name).join(" / ") : pfad;
  return (
    <>
      <div className="actions" style={{ alignItems: "center", justifyContent: "space-between" }}>
        <p style={{ margin: 0, overflowWrap: "anywhere" }}>
          Angemeldet als <strong>{clouds[art].konto}</strong>
        </p>
        {abmelden && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                onAbgemeldet(trennungText(clouds[art], await trennen({ data: { art } })));
                await router.invalidate();
              })
            }
          >
            Abmelden
          </button>
        )}
      </div>
      <NoticeBanner notice={notice} />
      <FieldGroup label={`Ordner in ${clouds[art].name}`} hint="Unterordner darin sieht OpenBuch nicht an" error={fehler || stand?.fehler || undefined}>
        <div className="stack" style={{ gap: 8 }}>
          <p aria-live="polite" style={{ margin: 0, color: "var(--ink)", fontSize: "1rem", overflowWrap: "anywhere" }}>
            {ort ? <strong>{ort}</strong> : <span className="muted">{oben}</span>}
          </p>
          {offen ? (
            <div className="actions" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
              {weg.length > 0 && (
                <button type="button" className="btn btn-sm" onClick={() => gehe(weg.slice(0, -1))}>
                  ‹ Zurück
                </button>
              )}
              {stand?.ordner.map((o) => (
                <button key={o.id} type="button" className="btn btn-sm" aria-label={`${o.name} öffnen`} onClick={() => gehe([...weg, o])}>
                  {o.name} ›
                </button>
              ))}
              {!stand && <span className="muted small">Ordner werden geladen …</span>}
              {stand && !stand.fehler && stand.ordner.length === 0 && <span className="muted small">Keine Unterordner</span>}
            </div>
          ) : (
            <div className="actions" style={{ justifyContent: "flex-start" }}>
              <button type="button" className="btn btn-sm" onClick={() => gehe([])}>
                Anderen Ordner wählen
              </button>
            </div>
          )}
        </div>
      </FieldGroup>
    </>
  );
}

const LISTE = { margin: 0, paddingLeft: 20, gap: 4 };

const SchritteOnedrive = () => (
  <ol className="small stack" style={LISTE}>
    <li>
      Im <NewTabLink href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade">Microsoft Entra Admin Center</NewTabLink> eine
      App registrieren, Plattform „Web“ mit der Weiterleitungsadresse.
    </li>
    <li>Unter „Zertifikate und Geheimnisse“ einen geheimen Clientschlüssel anlegen und seinen Wert kopieren. Er läuft nach höchstens 24 Monaten ab.</li>
    <li>Unter „API-Berechtigungen“ für Microsoft Graph die delegierte Berechtigung Files.ReadWrite hinzufügen.</li>
    <li>Anwendungs-ID (Client) und den Wert hier eintragen. Je nach Verzeichnis muss ein Administrator der App noch zustimmen.</li>
  </ol>
);

const SchritteGoogle = () => (
  <ol className="small stack" style={LISTE}>
    <li>
      In der <NewTabLink href="https://console.cloud.google.com/apis/library/drive.googleapis.com">Google Cloud Console</NewTabLink> ein Projekt anlegen und die
      Google Drive API einschalten.
    </li>
    <li>
      Unter <NewTabLink href="https://console.cloud.google.com/auth/audience">Zielgruppe</NewTabLink> „Intern“ wählen (Google Workspace) oder „Extern“ und die
      App veröffentlichen. Im Testmodus endet der Zugriff nach 7 Tagen.
    </li>
    <li>
      Unter <NewTabLink href="https://console.cloud.google.com/auth/clients">Clients</NewTabLink> eine Webanwendung mit der Weiterleitungsadresse anlegen.
    </li>
    <li>
      Client-ID und Clientschlüssel hier eintragen. Google erlaubt den Zugriff nur auf alles in Drive; OpenBuch sieht nur in den Ordner, den du auswählst.
    </li>
  </ol>
);

const SchritteDropbox = () => (
  <ol className="small stack" style={LISTE}>
    <li>
      In der <NewTabLink href="https://www.dropbox.com/developers/apps/create">App Console von Dropbox</NewTabLink> eine App anlegen: „Scoped access“ und „App
      folder“. Sie sieht dann nur ihren eigenen Ordner unter „Apps“.
    </li>
    <li>Unter „Permissions“ files.metadata.read, files.content.read und files.content.write setzen und speichern.</li>
    <li>Unter „Settings“ die Weiterleitungsadresse bei „Redirect URIs“ eintragen.</li>
    <li>App key und App secret hier eintragen.</li>
  </ol>
);

const SCHRITTE = { onedrive: SchritteOnedrive, googledrive: SchritteGoogle, dropbox: SchritteDropbox };
