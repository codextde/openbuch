import { type ReactNode, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";

export interface Clientangaben {
  clientId: string;
  clientSecret: string;
  tenant: string;
}

export interface Clientstand {
  clientId: string;
  tenant: string;
  /** Der Clientschlüssel ist gespeichert und darf leer bleiben */
  hatSchluessel: boolean;
  /** Warum der Anbieter nicht hierher zurückleiten kann */
  adressProblem: string | null;
}

/**
 * Eigenen Client bei Google, Microsoft oder Dropbox eintragen und sich dort anmelden: für das Postfach zum Versand und die Belegordner in
 * der Cloud. `children` sind die Schritte beim Anbieter, `namen` die Bezeichnungen, die er selbst verwendet. Ohne eigenes `<form>`.
 */
export function AnmeldeFelder({
  stand,
  redirectUrl,
  knopf,
  mitVerzeichnis = false,
  namen = { id: "Client-ID", schluessel: "Clientschlüssel" },
  busy,
  onAnmelden,
  children,
}: {
  stand: Clientstand;
  redirectUrl: string;
  knopf: string;
  mitVerzeichnis?: boolean;
  namen?: { id: string; schluessel: string };
  busy: boolean;
  onAnmelden: (angaben: Clientangaben) => void;
  children: ReactNode;
}) {
  const [clientId, setClientId] = useState(stand.clientId);
  const [clientSecret, setClientSecret] = useState("");
  const [tenant, setTenant] = useState(stand.tenant);
  const { form, error, check } = useSubmitCheck({
    clientId: clientId.trim() ? null : `${namen.id} fehlt.`,
    clientSecret: clientSecret.trim() || stand.hatSchluessel ? null : `${namen.schluessel} fehlt.`,
  });
  return (
    <div className="stack" ref={form}>
      {stand.adressProblem && (
        <div className="banner banner-warn" role="note">
          {stand.adressProblem}
        </div>
      )}
      {children}
      <Weiterleitung adresse={redirectUrl} />
      <div className="form-row cols-2">
        <Field label={namen.id} error={error("clientId")}>
          {(control) => <input {...control} value={clientId} autoComplete="off" spellCheck={false} onChange={(e) => setClientId(e.target.value)} />}
        </Field>
        <Field label={namen.schluessel} error={error("clientSecret")} hint={stand.hatSchluessel ? "Leer lassen, um den gespeicherten zu behalten" : undefined}>
          {(control) => (
            <input {...control} type="password" value={clientSecret} autoComplete="new-password" onChange={(e) => setClientSecret(e.target.value)} />
          )}
        </Field>
      </div>
      {mitVerzeichnis && (
        <Field label="Verzeichnis-ID (Mandant)" hint="Nur nötig, wenn die App auf dein Verzeichnis beschränkt ist">
          {(control) => <input {...control} value={tenant} autoComplete="off" spellCheck={false} onChange={(e) => setTenant(e.target.value)} />}
        </Field>
      )}
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || stand.adressProblem !== null}
          onClick={() => check() && onAnmelden({ clientId, clientSecret, tenant })}
        >
          {knopf}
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
      <Field label="Weiterleitungsadresse" style={{ flex: "1 1 260px" }}>
        {(control) => <input {...control} className="mono" value={adresse} readOnly onFocus={(e) => e.target.select()} />}
      </Field>
      <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(adresse).then(() => setKopiert(true))}>
        {kopiert ? "Kopiert" : "Kopieren"}
      </button>
    </div>
  );
}
