import { kalenderjahr, kalenderjahrZeitraum } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { errorMessage, fehlerFelder } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getQonto, qontoAbrufenFn, speichereQontoFn } from "../../server/functions/qonto.ts";

export type QontoVerbindung = NonNullable<Awaited<ReturnType<typeof getQonto>>["verbindung"]>;

const RHYTHMEN = [
  { value: "stuendlich", label: "Stündlich" },
  { value: "taeglich", label: "Täglich" },
];

type Props = {
  verbindung: QontoVerbindung | null;
  heute: string;
  onDone: () => Promise<unknown>;
  onVerbunden: (meldung: Notice) => void;
};

export function QontoFormular({ verbindung: v, heute, onDone, onVerbunden }: Props) {
  const speichern = useServerFn(speichereQontoFn);
  const abrufen = useServerFn(qontoAbrufenFn);
  const [login, setLogin] = useState("");
  const [schluessel, setSchluessel] = useState("");
  const [ab, setAb] = useState(v?.ab ?? kalenderjahrZeitraum(kalenderjahr(heute)).von);
  const [belege, setBelege] = useState(v?.belege ?? true);
  const [umsaetze, setUmsaetze] = useState(v ? v.konten.some((k) => k.umsaetze) : false);
  const [rhythmus, setRhythmus] = useState<"stuendlich" | "taeglich">(v?.rhythmus ?? "stuendlich");
  const { busy, notice, setNotice, run } = useAction();
  const bleibt = v !== null && !login.trim() && !schluessel.trim();
  const [abgelehnt, setAbgelehnt] = useState<string>();
  const { form, error, check } = useSubmitCheck({
    login: bleibt || login.trim() ? null : "Trag den Login aus Qonto ein.",
    schluessel: bleibt || schluessel.trim() ? null : "Trag den geheimen Schlüssel aus Qonto ein.",
    ab: !ab ? "Gib den ersten Tag an." : ab > heute ? "Der Tag liegt in der Zukunft." : null,
    belege: belege || umsaetze ? null : "Wähle Belege, Umsätze oder beides.",
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    setAbgelehnt(undefined);
    void run(async () => {
      const gespeichert = await speichern({ data: { login, schluessel, ab, belege, umsaetze, rhythmus } }).catch((e: unknown) => {
        // Lehnt Qonto den Zugang ab, steht das am Schlüssel
        if (!fehlerFelder(e).includes("schluessel")) throw e;
        setAbgelehnt(errorMessage(e));
      });
      if (!gespeichert) return;
      const { hinweis } = gespeichert;
      const ergebnis = v ? null : await abrufen();
      setLogin("");
      setSchluessel("");
      const text = [ergebnis?.meldung ?? "Gespeichert.", hinweis].filter(Boolean).join(" ");
      const meldung = { tone: ergebnis && !ergebnis.ok ? "danger" : "ok", text } as const;
      // Nach dem Verbinden beginnt das Formular neu, die Meldung steht dann an der Verbindung
      if (!v) onVerbunden(meldung);
      await onDone();
      if (v) setNotice(meldung);
    });
  }

  return (
    <section className="card stack" aria-labelledby="qonto-zugang">
      <h2 id="qonto-zugang">{v ? "Einstellungen" : "Zugang"}</h2>
      {!v && (
        <p className="small muted" style={{ margin: 0 }}>
          Den Schlüssel legst du in der <NewTabLink href="https://app.qonto.com">Qonto-App</NewTabLink> unter „Integrationen und Partnerschaften ›
          API-Schlüssel“ an. Er darf nur lesen, keine Zahlungen auslösen, und liegt hier verschlüsselt.
        </p>
      )}
      <form ref={form} onSubmit={onSubmit} noValidate className="stack">
        <div className="form-row cols-2">
          <Field label="Login" error={error("login")} hint={v ? "Leer lassen behält den Zugang." : undefined}>
            {(control) => <input {...control} autoComplete="off" value={login} onChange={(e) => setLogin(e.target.value)} />}
          </Field>
          <Field label="Geheimer Schlüssel" error={error("schluessel") ?? abgelehnt}>
            {(control) => <input {...control} type="password" autoComplete="new-password" value={schluessel} onChange={(e) => setSchluessel(e.target.value)} />}
          </Field>
        </div>
        <Haken label="Belege abrufen" checked={belege} onChange={setBelege} error={error("belege")}>
          Dateien an Ausgaben kommen in die Belege zum Prüfen, mit ihrem Umsatz verbunden.
        </Haken>
        <Haken label="Umsätze abrufen" checked={umsaetze} onChange={setUmsaetze}>
          Statt über Datei, Enable Banking oder FinTS: Ein Konto bekommt seine Umsätze nur auf einem Weg.
        </Haken>
        <div className="form-row cols-2">
          <Field label="Ab" error={error("ab")} hint="Der erste Abruf geht bis zu diesem Tag zurück.">
            {(control) => <DatumFeld {...control} value={ab} onChange={setAb} />}
          </Field>
          <Field label="Automatisch">
            {(control) => <Select {...control} value={rhythmus} options={RHYTHMEN} onChange={(wert) => setRhythmus(wert as typeof rhythmus)} />}
          </Field>
        </div>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? (v ? "Speichert …" : "Verbindet …") : v ? "Speichern" : "Verbinden und abrufen"}
          </button>
        </div>
      </form>
    </section>
  );
}

function Haken({
  label,
  checked,
  onChange,
  error,
  children,
}: {
  label: string;
  checked: boolean;
  onChange: (wert: boolean) => void;
  error?: string | undefined;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input type="checkbox" checked={checked} aria-describedby={id} aria-invalid={error ? true : undefined} onChange={(e) => onChange(e.target.checked)} />
        {label}
      </label>
      <div id={id} className={error ? "field-error" : "field-hint"}>
        {error ?? children}
      </div>
    </div>
  );
}
