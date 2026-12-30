import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { formatDate } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import type { getMcpSettings } from "../server/functions/mcp.ts";
import { createOAuthAppFn, deleteOAuthAppFn, setAppsSelbstAnmeldenFn } from "../server/functions/oauth-apps.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { NewTabLink } from "./NewTabLink.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Status } from "./Status.tsx";

type Data = Awaited<ReturnType<typeof getMcpSettings>>["apps"];
type App = Data["apps"][number];

const APP_DOCS = "https://haben.app/api-apps.html";

/** Einstellungen → KI-Assistenten und API: Apps, die sich mit Klick verbinden statt mit einem kopierten Token */
export function AppsCard({ data }: { data: Data }) {
  const router = useRouter();
  const remove = useServerFn(deleteOAuthAppFn);
  const erlauben = useServerFn(setAppsSelbstAnmeldenFn);
  const { busy, notice, run } = useAction();
  const [neu, setNeu] = useState<{ name: string; clientId: string; secret: string } | null>(null);
  const [weg, setWeg] = useState<App | null>(null);
  const hinweisId = useId();

  const aktion = (work: () => Promise<unknown>, text?: string) =>
    void run(async () => {
      await work();
      await router.invalidate();
    }, text);

  return (
    <section className="card" aria-labelledby="apps-heading">
      <h2 id="apps-heading">Apps verbinden (OAuth)</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Eine App mit OAuth 2.1 verbindest du mit einem Klick in der App: OpenBuch zeigt dir, welche Rechte sie möchte, und du lässt sie zu. Trage sie hier ein
        und gib ihr Client-ID und Secret. Die Verbindung steht danach oben unter API-Tokens. <NewTabLink href={APP_DOCS}>Anleitung für Apps</NewTabLink>
      </p>
      {neu && <NeueApp app={neu} />}
      {data.apps.map((app) => (
        <div className="history-row" key={app.id}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <span style={{ fontWeight: 500 }}>
              {app.name}{" "}
              <Status tone={app.verbunden ? "ok" : "neutral"} inline>
                {app.verbunden ? "Verbunden" : "Nicht verbunden"}
              </Status>
            </span>
            <span className="small muted" style={{ overflowWrap: "anywhere" }}>
              Client-ID <span className="mono">{app.clientId}</span> · zurück zu <span className="mono">{app.redirectUris.join(", ")}</span> · eingetragen{" "}
              {formatDate(app.createdAt)}
            </span>
          </div>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setWeg(app)}>
            Entfernen
          </button>
        </div>
      ))}
      <AppEintragen busy={busy} onNeu={setNeu} />
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={data.selbstAnmelden}
            disabled={busy}
            aria-describedby={hinweisId}
            onChange={(event) => {
              const erlaubt = event.currentTarget.checked;
              aktion(() => erlauben({ data: { erlaubt } }));
            }}
          />
          Apps dürfen sich selbst anmelden
        </label>
        <span className="field-hint" id={hinweisId}>
          Dann brauchst du eine App nicht vorher einzutragen. Zugriff bekommt sie auch so erst, wenn du auf der Seite von OpenBuch „Zulassen“ wählst.
        </span>
      </div>
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={weg !== null}
        title={`„${weg?.name}“ entfernen?`}
        confirmLabel="Entfernen"
        danger
        onClose={() => setWeg(null)}
        onConfirm={() => weg && aktion(() => remove({ data: { id: weg.id } }), "App entfernt.")}
      >
        <p>Die App verliert sofort den Zugriff, und ihre Client-ID gilt nicht mehr.</p>
      </ConfirmDialog>
    </section>
  );
}

/** Gerade eingetragen: das Secret nur jetzt, wie ein Token */
function NeueApp({ app }: { app: { name: string; clientId: string; secret: string } }) {
  return (
    <div className="form-grid">
      <Field label={`Client-ID für „${app.name}“`}>
        {(control) => <input {...control} readOnly className="mono" value={app.clientId} onFocus={(e) => e.currentTarget.select()} />}
      </Field>
      <Field label="Client-Secret (wird nur jetzt angezeigt)">
        {(control) => <input {...control} readOnly className="mono" value={app.secret} onFocus={(e) => e.currentTarget.select()} />}
      </Field>
    </div>
  );
}

function AppEintragen({ busy: gesperrt, onNeu }: { busy: boolean; onNeu: (app: { name: string; clientId: string; secret: string }) => void }) {
  const router = useRouter();
  const create = useServerFn(createOAuthAppFn);
  const { busy: laeuft, notice, run } = useAction();
  const busy = gesperrt || laeuft;
  const [name, setName] = useState("");
  const [redirectUri, setRedirectUri] = useState("");
  const { form, error, check } = useSubmitCheck({
    name: name.trim() === "" ? "Name fehlt." : null,
    redirectUri: URL.canParse(redirectUri.trim()) ? null : "Trage die vollständige Adresse ein, etwa https://app.example.de/callback.",
  });
  useFokusNachSperre(busy);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      onNeu({ name: name.trim(), ...(await create({ data: { name, redirectUri } })) });
      await router.invalidate();
      setName("");
      setRedirectUri("");
    });
  }

  return (
    <form ref={form} noValidate onSubmit={onSubmit} aria-label="Neue App">
      <fieldset className="form-grid fieldset-plain" disabled={busy}>
        <Field label="Name der App" error={error("name")}>
          {(control) => (
            <input {...control} required maxLength={80} value={name} placeholder="Shop-Anbindung" onChange={(e) => setName(e.currentTarget.value)} />
          )}
        </Field>
        <Field label="Rücksprungadresse" hint="Nennt dir die App, oft als „Redirect URI“ oder „Callback URL“." error={error("redirectUri")}>
          {(control) => (
            <input
              {...control}
              type="url"
              required
              maxLength={500}
              value={redirectUri}
              placeholder="https://app.example.de/oauth/callback"
              onChange={(e) => setRedirectUri(e.currentTarget.value)}
            />
          )}
        </Field>
        <div className="actions" style={{ gridColumn: "1 / -1" }}>
          <button type="submit" className="btn" disabled={busy}>
            App eintragen
          </button>
        </div>
      </fieldset>
      <NoticeBanner notice={notice} />
    </form>
  );
}
