import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getPortalEinstellungen, savePortalEinstellungen } from "../../server/functions/kundenportal.ts";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

export type PortalDaten = Awaited<ReturnType<typeof getPortalEinstellungen>>;

/** Kundenportal ein- und ausschalten, mit Adresse, Dauer und den Links, die auf der öffentlichen Seite stehen */
export function PortalEinstellungenCard({ data }: { data: PortalDaten }) {
  const router = useRouter();
  const save = useServerFn(savePortalEinstellungen);
  const { busy, notice, run } = useAction();
  const [werte, setWerte] = useState({ ...data.settings, validDays: String(data.settings.validDays) });
  const setze = (neu: Partial<typeof werte>) => setWerte((bisher) => ({ ...bisher, ...neu }));

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      await save({ data: { ...werte, validDays: Number(werte.validDays) } });
      await router.invalidate();
    }, "Kundenportal gespeichert.");
  };

  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-labelledby="portal-heading">
      <h2 id="portal-heading">Kundenlinks</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Kunden öffnen einen Beleg über einen geheimen Link und ihre Postleitzahl, ohne Konto. Angebote nehmen sie dort an oder lehnen sie ab.
      </p>
      <label className="checkbox">
        <input type="checkbox" checked={werte.active} onChange={(e) => setze({ active: e.target.checked })} />
        Kundenportal einschalten
      </label>
      {data.settings.active && !werte.active && (
        <div className="banner banner-warn" role="status">
          <span>
            Alle Links öffnen dann nichts mehr. Offen bleiben nur Verträge, die Privatkunden online geschlossen haben, solange sie sie widerrufen können (§ 356a
            BGB).
          </span>
        </div>
      )}
      {werte.active && (
        <>
          <label className="checkbox">
            <input type="checkbox" checked={werte.linkInMails} onChange={(e) => setze({ linkInMails: e.target.checked })} />
            Link in jede E-Mail mit Angebot, Rechnung oder Mahnung setzen
          </label>
          <div className="form-row cols-2">
            <Field label="Links gelten (Tage)" hint="Mindestens bis 14 Tage nach der Frist des Belegs">
              {(control) => (
                <input
                  {...control}
                  type="number"
                  min={7}
                  max={730}
                  step={1}
                  required
                  value={werte.validDays}
                  onChange={(e) => setze({ validDays: e.target.value })}
                />
              )}
            </Field>
            <Field
              label="Eigene Adresse (optional)"
              hint={`Leer: ${data.instanz}. Eine eigene muss auf diese Instanz zeigen und liefert nur das Kundenportal.`}
            >
              {(control) => (
                <input
                  {...control}
                  type="url"
                  placeholder="https://kunden.example.de"
                  value={werte.baseUrl}
                  onChange={(e) => setze({ baseUrl: e.target.value })}
                />
              )}
            </Field>
            <Field label="Impressum (Adresse)" hint="Die Seite nennt Firma, Kontakt und Register selbst">
              {(control) => (
                <input {...control} type="url" placeholder="https://" value={werte.imprintUrl} onChange={(e) => setze({ imprintUrl: e.target.value })} />
              )}
            </Field>
            <Field label="Datenschutzhinweise (Adresse)" hint="Nenn dort auch das Kundenportal (Art. 13 DSGVO)">
              {(control) => (
                <input {...control} type="url" placeholder="https://" value={werte.privacyUrl} onChange={(e) => setze({ privacyUrl: e.target.value })} />
              )}
            </Field>
          </div>
        </>
      )}
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
