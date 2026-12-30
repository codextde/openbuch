import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import type { Notice } from "../../lib/use-action.ts";
import type { getMailSettings } from "../../server/functions/mail.ts";
import { connectPostfach, disconnectPostfach } from "../../server/functions/openbuch-postfach.ts";
import { QUELLCODE } from "../Herkunft.tsx";

export const POSTFACHWEGE = ["google", "microsoft"] as const;
export type Postfachweg = (typeof POSTFACHWEGE)[number];
export const istPostfach = (weg: string): weg is Postfachweg => weg === "google" || weg === "microsoft";

type Data = Awaited<ReturnType<typeof getMailSettings>>;
type Run = (work: () => Promise<Notice>) => Promise<unknown>;

const NAME: Record<Postfachweg, string> = { google: "Google", microsoft: "Microsoft" };
const DOKU = `${QUELLCODE}/blob/main/docs/einrichtung-email-konto.md`;

/** Versandweg „Google-Konto“ oder „Microsoft-Konto“: verbinden mit dem eigenen Client, trennen und was nicht mehr geht */
export function PostfachFelder({ anbieter, data, busy, run }: { anbieter: Postfachweg; data: Data; busy: boolean; run: Run }) {
  const postfach = data.settings?.postfach?.provider === anbieter ? data.settings.postfach : null;
  const { letzterFehler } = data.postfaecher[anbieter];
  return (
    <>
      {postfach?.entzogen && (
        <div className="banner banner-danger" role="alert">
          {NAME[anbieter]} hat den Zugriff auf {postfach.address} beendet. Bis du das Postfach neu verbindest, geht keine E-Mail hinaus.
        </div>
      )}
      {letzterFehler && (
        <div className="banner banner-danger" role="alert">
          {letzterFehler}
        </div>
      )}
      {postfach && !postfach.entzogen ? (
        <Verbunden anbieter={anbieter} address={postfach.address} busy={busy} run={run} />
      ) : (
        <Verbinden anbieter={anbieter} data={data} busy={busy} run={run} />
      )}
    </>
  );
}

function Verbunden({ anbieter, address, busy, run }: { anbieter: Postfachweg; address: string; busy: boolean; run: Run }) {
  const trennen = useServerFn(disconnectPostfach);
  const [offen, setOffen] = useState(false);
  return (
    <div className="actions" style={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
      <p style={{ margin: 0 }}>
        Verbunden mit <strong>{address}</strong>. OpenBuch darf dort nur senden.
      </p>
      <button type="button" className="btn" disabled={busy} onClick={() => setOffen(true)}>
        Verbindung trennen
      </button>
      <ConfirmDialog
        open={offen}
        title={`Verbindung zu ${address} trennen?`}
        confirmLabel="Verbindung trennen"
        danger
        onConfirm={() =>
          void run(async () => {
            const { widerrufen } = await trennen();
            const rest = widerrufen ? "" : ` Entzieh OpenBuch den Zugriff auch in deinem ${NAME[anbieter]}-Konto.`;
            return { tone: "ok", text: `Verbindung getrennt.${rest}` };
          })
        }
        onClose={() => setOffen(false)}
      >
        <p>OpenBuch vergisst den Zugriff und sendet keine E-Mails mehr, bis du ein Postfach verbindest. Vorlagen, Signatur und Erinnerungen bleiben.</p>
      </ConfirmDialog>
    </div>
  );
}

function Verbinden({ anbieter, data, busy, run }: { anbieter: Postfachweg; data: Data; busy: boolean; run: Run }) {
  const verbinden = useServerFn(connectPostfach);
  const stand = data.postfaecher[anbieter];
  const [clientId, setClientId] = useState(stand.clientId);
  const [clientSecret, setClientSecret] = useState("");
  const [tenant, setTenant] = useState(stand.tenant);
  const name = NAME[anbieter];
  const { form, error, check } = useSubmitCheck({
    clientId: clientId.trim() ? null : "Client-ID fehlt.",
    clientSecret: clientSecret.trim() || stand.hatSchluessel ? null : "Clientschlüssel fehlt.",
  });
  const los = () => {
    if (!check()) return;
    void run(async () => {
      const { url } = await verbinden({ data: { provider: anbieter, clientId, clientSecret, tenant } });
      window.location.assign(url);
      return null;
    });
  };
  return (
    <div className="stack" ref={form}>
      <p className="small muted" style={{ margin: 0 }}>
        Du meldest dich bei {name} an und erlaubst OpenBuch, von deinem Postfach zu senden. Lesen kann OpenBuch es nicht. Dafür legst du bei {name} einmal eine
        eigene App an. <NewTabLink href={DOKU}>Einrichtung Schritt für Schritt</NewTabLink>
      </p>
      {stand.adressProblem && (
        <div className="banner banner-warn" role="note">
          {stand.adressProblem}
        </div>
      )}
      {anbieter === "google" ? <SchritteGoogle /> : <SchritteMicrosoft />}
      <Weiterleitung adresse={data.postfaecher.redirectUrl} />
      <div className="form-row cols-2">
        <Field label="Client-ID" error={error("clientId")}>
          {(control) => <input {...control} value={clientId} autoComplete="off" spellCheck={false} onChange={(e) => setClientId(e.target.value)} />}
        </Field>
        <Field label="Clientschlüssel" error={error("clientSecret")} hint={stand.hatSchluessel ? "Leer lassen, um den gespeicherten zu behalten" : undefined}>
          {(control) => (
            <input {...control} type="password" value={clientSecret} autoComplete="new-password" onChange={(e) => setClientSecret(e.target.value)} />
          )}
        </Field>
      </div>
      {anbieter === "microsoft" && (
        <Field label="Verzeichnis-ID (Mandant)" hint="Nur nötig, wenn die App auf dein Verzeichnis beschränkt ist">
          {(control) => <input {...control} value={tenant} autoComplete="off" spellCheck={false} onChange={(e) => setTenant(e.target.value)} />}
        </Field>
      )}
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={busy || stand.adressProblem !== null} onClick={los}>
          Mit {name} verbinden
        </button>
      </div>
    </div>
  );
}

/** Die Adresse, zu der der Anbieter nach der Anmeldung zurückleitet, zum Kopieren in seine App */
function Weiterleitung({ adresse }: { adresse: string }) {
  const [kopiert, setKopiert] = useState(false);
  return (
    <div className="actions" style={{ alignItems: "flex-end" }}>
      <Field label="Weiterleitungsadresse" style={{ flex: 1, minWidth: 0 }}>
        {(control) => <input {...control} className="mono" value={adresse} readOnly onFocus={(e) => e.target.select()} />}
      </Field>
      <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(adresse).then(() => setKopiert(true))}>
        {kopiert ? "Kopiert" : "Kopieren"}
      </button>
    </div>
  );
}

const SCHRITTE = { margin: 0, paddingLeft: 20, gap: 4 };

const SchritteGoogle = () => (
  <ol className="small stack" style={SCHRITTE}>
    <li>
      In der <NewTabLink href="https://console.cloud.google.com/apis/library/gmail.googleapis.com">Google Cloud Console</NewTabLink> ein Projekt anlegen und die
      Gmail API einschalten.
    </li>
    <li>
      Unter <NewTabLink href="https://console.cloud.google.com/auth/audience">Zielgruppe</NewTabLink> „Intern“ wählen (Google Workspace) oder „Extern“ und die
      App veröffentlichen. Im Testmodus endet der Zugriff nach 7 Tagen.
    </li>
    <li>
      Unter <NewTabLink href="https://console.cloud.google.com/auth/clients">Clients</NewTabLink> eine Webanwendung mit der Weiterleitungsadresse anlegen.
    </li>
    <li>Client-ID und Clientschlüssel hier eintragen. Beim Verbinden warnt Google, dass die App nicht überprüft ist: Es ist deine eigene.</li>
  </ol>
);

const SchritteMicrosoft = () => (
  <ol className="small stack" style={SCHRITTE}>
    <li>
      Im <NewTabLink href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade">Microsoft Entra Admin Center</NewTabLink> eine
      App registrieren, Plattform „Web“ mit der Weiterleitungsadresse.
    </li>
    <li>Unter „Zertifikate und Geheimnisse“ einen geheimen Clientschlüssel anlegen und seinen Wert kopieren. Er läuft nach höchstens 24 Monaten ab.</li>
    <li>Unter „API-Berechtigungen“ für Microsoft Graph die delegierte Berechtigung Mail.Send hinzufügen.</li>
    <li>Anwendungs-ID (Client) und den Wert hier eintragen. Je nach Verzeichnis muss ein Administrator der App noch zustimmen.</li>
  </ol>
);
