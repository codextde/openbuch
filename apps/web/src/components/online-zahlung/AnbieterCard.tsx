import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { fehlerFelder, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { zahlungsartNamen } from "../../lib/zahlungsarten.ts";
import { pruefeZahlungszugang, removeZahlungszugang, saveZahlungszugang } from "../../server/functions/online-zahlung.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { Field } from "../Field.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Status } from "../Status.tsx";
import type { OnlineZahlungDaten } from "./VorgabenCard.tsx";

type Anbieter = OnlineZahlungDaten["anbieter"][number];
type Verbindung = NonNullable<Anbieter["verbindung"]>;

/** Ein Zahlungsdienstleister: verbinden, sein Stand, ändern und entfernen */
export function AnbieterCard({ anbieter }: { anbieter: Anbieter }) {
  const { provider, name, verbindung } = anbieter;
  const router = useRouter();
  const pruefen = useServerFn(pruefeZahlungszugang);
  const entfernen = useServerFn(removeZahlungszugang);
  const { busy, notice, run } = useAction();
  const [formular, setFormular] = useState(false);
  const [weg, setWeg] = useState(false);
  const danach = (arbeit: () => Promise<unknown>) => async () => {
    try {
      await arbeit();
    } finally {
      await router.invalidate();
    }
  };
  return (
    <section className="card" aria-labelledby={`anbieter-${provider}`}>
      <h2 id={`anbieter-${provider}`}>{name}</h2>
      {verbindung && <Stand anbieter={anbieter} verbindung={verbindung} />}
      <NoticeBanner notice={notice} />
      {formular ? (
        <ZugangForm anbieter={anbieter} onFertig={() => setFormular(false)} />
      ) : (
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={() => setFormular(true)}>
            {verbindung ? "Zugang ändern" : `${name} verbinden`}
          </button>
          {verbindung && (
            <>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  void run(
                    danach(() => pruefen({ data: provider })),
                    "Der Zugang ist in Ordnung.",
                  )
                }
              >
                Zugang prüfen
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setWeg(true)}>
                Entfernen
              </button>
            </>
          )}
        </div>
      )}
      <ConfirmDialog
        open={weg}
        title={`${name} entfernen?`}
        confirmLabel="Entfernen"
        danger
        onClose={() => setWeg(false)}
        onConfirm={() => void run(danach(() => entfernen({ data: provider })))}
      >
        <p>Kunden können dann nicht mehr über {name} bezahlen. Den Ausgang laufender Zahlungen erfährt OpenBuch nicht mehr; bisherige bleiben im Verlauf.</p>
      </ConfirmDialog>
    </section>
  );
}

function Stand({ anbieter: { name, provider, meldungsadresse }, verbindung: v }: { anbieter: Anbieter; verbindung: Verbindung }) {
  const arten = zahlungsartNamen(v.methods);
  return (
    <>
      {v.unlesbar && (
        <div className="banner banner-danger" role="alert">
          <span>Der gespeicherte Zugang ist nicht mehr lesbar. Trag ihn neu ein.</span>
        </div>
      )}
      {v.lastError && v.lastErrorAt && (
        <div className="banner banner-warn" role="status">
          <span>
            Letzter Fehler am {formatDateTime(v.lastErrorAt)}: {v.lastError}
          </span>
        </div>
      )}
      <dl className="facts" style={{ maxWidth: 560 }}>
        <dt>Stand</dt>
        <dd>
          <Status tone={v.unlesbar || v.lastError ? "warn" : "ok"}>{v.unlesbar ? "Nicht lesbar" : "Verbunden"}</Status>
        </dd>
        <dt>Konto</dt>
        <dd style={{ overflowWrap: "anywhere" }}>{[v.accountName, v.accountId].filter(Boolean).join(" · ")}</dd>
        <dt>Verbunden seit</dt>
        <dd>{formatDateTime(v.createdAt)}</dd>
        <dt>Zugang endet auf</dt>
        <dd>{v.keyHint}</dd>
        {arten.length > 0 && (
          <>
            <dt>Zahlungsarten</dt>
            <dd>{arten.join(", ")}</dd>
          </>
        )}
        <dt>Geprüft</dt>
        <dd>{formatDateTime(v.checkedAt)}</dd>
      </dl>
      {v.notes.map((note) => (
        <p key={note} className="small" style={{ margin: 0 }}>
          {note}
        </p>
      ))}
      {!v.abruf && provider !== "mollie" && (
        <p className="small" style={{ margin: 0 }}>
          OpenBuch ruft die Umsätze dieses Kontos noch nicht ab. Damit Zahlungen auf ihre Rechnung gebucht werden,{" "}
          <Link to="/bank/verbinden/$anbieter" params={{ anbieter: provider }}>
            verbinde {name} auch bei den Konten
          </Link>
          .
        </p>
      )}
      {!v.meldungen && (
        <p className="small muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
          Ohne Webhook fragt OpenBuch stündlich nach und wenn der Kunde zurückkommt. Sofort geht es mit einem Webhook auf {meldungsadresse}.
        </p>
      )}
    </>
  );
}

function ZugangForm({ anbieter, onFertig }: { anbieter: Anbieter; onFertig: () => void }) {
  const { provider, name, link, anleitung, felder, verbindung, meldungsadresse } = anbieter;
  const router = useRouter();
  const save = useServerFn(saveZahlungszugang);
  const { busy, notice, run } = useAction();
  const [fehler, setFehler] = useState<{ feld: string; text: string } | null>(null);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const daten = new FormData(event.currentTarget);
    const eingabe = Object.fromEntries(felder.map((f) => [f.name, String(daten.get(f.name) ?? "")]));
    setFehler(null);
    void run(async () => {
      try {
        await save({ data: { provider, eingabe } });
      } catch (error) {
        const [feld] = fehlerFelder(error);
        if (!feld || !(error instanceof Error)) throw error;
        return setFehler({ feld, text: error.message });
      }
      await router.invalidate();
      onFertig();
    });
  };

  return (
    <form noValidate className="stack" onSubmit={onSubmit} aria-label={`Zugang zu ${name}`}>
      <p className="small muted" style={{ margin: 0 }}>
        {anleitung} <NewTabLink href={link.url}>{link.text}</NewTabLink>
      </p>
      {felder.map((f) => (
        <Field
          key={f.name}
          label={f.optional ? `${f.label} (optional)` : f.label}
          hint={verbindung ? `${f.hint}. Leer lassen behält den gespeicherten Wert.` : f.hint}
          error={fehler?.feld === f.name ? fehler.text : undefined}
        >
          {(control) => <input {...control} name={f.name} type="password" autoComplete="off" spellCheck={false} maxLength={500} />}
        </Field>
      ))}
      {felder.some((f) => f.optional) && (
        <p className="small muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
          Adresse für den Webhook: {meldungsadresse}
        </p>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Der Zugang liegt verschlüsselt in deiner Datenbank. Das Geld geht direkt auf dein Konto bei {name}.
      </p>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {verbindung ? "Prüfen und speichern" : "Prüfen und verbinden"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onFertig}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}
