import { useId } from "react";
import type { getOAuthConsent } from "../server/functions/oauth.ts";
import type { TokenScope } from "../server/modules/mcp/index.ts";
import { DienstQuelle } from "./McpTokenQuelle.tsx";
import { FESTSCHREIBEN_SCOPE, istQuellenScope } from "./mcp-token-rechte.ts";

export type AppAnfrage = NonNullable<Extract<Awaited<ReturnType<typeof getOAuthConsent>>, { kind: "ok" }>["app"]>;
export interface AppWahl {
  scopes: readonly TokenScope[];
  finalizeSource: string;
  finalizeUnpaid: boolean;
}

/** Vorgabe: Lesen und Entwürfe wie verlangt; was ohne Klick bucht oder hinausschickt, hakt der Inhaber selbst an */
export const wahlVorgabe = (app: AppAnfrage): AppWahl => ({
  scopes: app.rechte.filter((recht) => !recht.sofort).map((recht) => recht.scope),
  finalizeSource: "",
  finalizeUnpaid: false,
});

export function wahlFehler({ scopes, finalizeSource }: AppWahl): string | null {
  if (scopes.length === 0) return "Hake mindestens ein Recht an oder lehne ab.";
  return scopes.some(istQuellenScope) && !finalizeSource ? "Wähle die Quelle, für die das Recht gilt." : null;
}

/** Was eine App verlangt, jedes Recht einzeln abwählbar; „Neu“ steht an dem, was die bestehende Verbindung noch nicht darf */
export function AppRechte({ app, wahl, busy, onChange }: { app: AppAnfrage; wahl: AppWahl; busy: boolean; onChange: (wahl: AppWahl) => void }) {
  const gruppen = [
    { titel: "Die App möchte", hinweis: null, rechte: app.rechte.filter((recht) => !recht.sofort) },
    {
      titel: "Wirkt ohne Klick in OpenBuch",
      hinweis: "Damit bucht, schreibt oder verschickt die App selbst oder ändert, wohin dein Geld geht. Hake nur an, was du ihr überlassen willst.",
      rechte: app.rechte.filter((recht) => recht.sofort),
    },
  ].filter((gruppe) => gruppe.rechte.length > 0);
  const ersteQuelle = wahl.scopes.find(istQuellenScope);
  return gruppen.map(({ titel, hinweis, rechte }) => (
    <fieldset className="fieldset-plain" key={titel}>
      <legend className="legende-leise">{titel}</legend>
      <div className="stack" style={{ gap: 12 }}>
        {hinweis && <p className="muted small">{hinweis}</p>}
        {rechte.map((recht) => (
          <Recht
            key={recht.scope}
            recht={recht}
            aktiv={wahl.scopes.includes(recht.scope)}
            busy={busy}
            onToggle={(aktiv) => onChange({ ...wahl, scopes: aktiv ? [...wahl.scopes, recht.scope] : wahl.scopes.filter((scope) => scope !== recht.scope) })}
          >
            {recht.scope === ersteQuelle && (
              <DienstQuelle
                festschreiben={wahl.scopes.includes(FESTSCHREIBEN_SCOPE)}
                quellen={app.quellen}
                finalizeSource={wahl.finalizeSource}
                finalizeSourceError={undefined}
                finalizeUnpaid={wahl.finalizeUnpaid}
                busy={busy}
                onFinalizeSourceChange={(finalizeSource) => onChange({ ...wahl, finalizeSource })}
                onFinalizeUnpaidChange={(finalizeUnpaid) => onChange({ ...wahl, finalizeUnpaid })}
              />
            )}
          </Recht>
        ))}
      </div>
    </fieldset>
  ));
}

function Recht({
  recht,
  aktiv,
  busy,
  onToggle,
  children,
}: {
  recht: AppAnfrage["rechte"][number];
  aktiv: boolean;
  busy: boolean;
  onToggle: (aktiv: boolean) => void;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input type="checkbox" checked={aktiv} disabled={busy} aria-describedby={id} onChange={(event) => onToggle(event.target.checked)} />
        <span>
          {recht.text}
          {recht.neu && <strong> (neu)</strong>}
        </span>
      </label>
      <span className="field-hint mono" id={id}>
        {recht.scope}
      </span>
      {children}
    </div>
  );
}
