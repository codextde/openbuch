import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { koppleKartengeraetFn, sucheKartengeraeteFn, trenneKartengeraetFn, verbindeKartengeraetFn } from "../../server/functions/ladenkasse-karte.ts";
import type { Kasse } from "./KasseFormular.tsx";

type Anbieter = "sumup" | "stripe";
type Geraete = Awaited<ReturnType<typeof sucheKartengeraeteFn>>;
interface Zugang {
  anbieter: Anbieter;
  schluessel: string;
  haendler: string;
}
const fuerServer = ({ anbieter, schluessel, haendler }: Zugang) => (anbieter === "sumup" ? { anbieter, schluessel, haendler } : { anbieter, schluessel });

/** Kartengerät einer Kasse: verbinden über das Konto des Inhabers bei SumUp oder Stripe, oder trennen */
export function Kartengeraet({ kasse, onClose }: { kasse: Kasse; onClose: () => void }) {
  return (
    <FormDialog open title={`Kartengerät von ${kasse.name}`} onClose={onClose}>
      {kasse.kartengeraet ? <Trennen kasse={kasse} geraet={kasse.kartengeraet} onClose={onClose} /> : <Verbinden kasse={kasse} onClose={onClose} />}
    </FormDialog>
  );
}

function Trennen({ kasse, geraet, onClose }: { kasse: Kasse; geraet: string; onClose: () => void }) {
  const router = useRouter();
  const trenne = useServerFn(trenneKartengeraetFn);
  const { busy, notice, run } = useAction();
  const absenden = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await run(() => trenne({ data: kasse.id })))) return;
    await router.invalidate();
    onClose();
  };
  return (
    <form noValidate onSubmit={absenden}>
      <div className="stack">
        <p style={{ margin: 0 }}>
          Die Kasse schickt jeden Betrag an „{geraet}“. Nach dem Trennen vergisst OpenBuch den Schlüssel, und der Kassierer tippt den Betrag wieder selbst ein.
        </p>
        <NoticeBanner notice={notice} />
      </div>
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-destructive" disabled={busy}>
          {busy ? "Wird getrennt …" : "Trennen"}
        </button>
      </div>
    </form>
  );
}

const HINWEIS: Record<Anbieter, string> = {
  sumup: "Für das SumUp Solo. Die Kasse schickt ihm den Betrag und fragt SumUp, ob bezahlt ist. Gebühren und Auszahlung bleiben zwischen dir und SumUp.",
  stripe: "Für Stripe Terminal mit einem Gerät, das selbst am Internet hängt (S700, S710, WisePOS E). Das Gerät legst du vorher im Stripe-Dashboard an.",
};

function Verbinden({ kasse, onClose }: { kasse: Kasse; onClose: () => void }) {
  const router = useRouter();
  const [suche, verbinde] = [useServerFn(sucheKartengeraeteFn), useServerFn(verbindeKartengeraetFn)];
  const { busy, notice, run } = useAction();
  const [zugang, setZugang] = useState<Zugang>({ anbieter: "sumup", schluessel: "", haendler: "" });
  const [geraete, setGeraete] = useState<Geraete | null>(null);
  const [geraet, setGeraet] = useState("");
  const { anbieter } = zugang;
  const aendere = (neu: Partial<Zugang>) => {
    setZugang((z) => ({ ...z, ...neu }));
    setGeraete(null);
  };
  const zeige = (liste: Geraete) => {
    setGeraete(liste);
    setGeraet((liste.find((g) => g.hinweis === "") ?? liste[0])?.id ?? "");
  };
  const pruefung = useSubmitCheck({
    schluessel: zugang.schluessel.trim() ? null : "Trag den Schlüssel ein.",
    haendler: anbieter === "stripe" || zugang.haendler.trim() ? null : "Trag deine Händlernummer ein.",
  });
  const absenden = async (event: FormEvent) => {
    event.preventDefault();
    if (!pruefung.check()) return;
    if (!geraete) return void run(async () => zeige(await suche({ data: fuerServer(zugang) })));
    if (!(await run(() => verbinde({ data: { kasseId: kasse.id, geraet, zugang: fuerServer(zugang) } })))) return;
    await router.invalidate();
    onClose();
  };
  return (
    <>
      <form ref={pruefung.form} noValidate onSubmit={absenden} id="lk-karte">
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <Optionsfelder
            label="Anbieter"
            value={anbieter}
            onChange={(neu: Anbieter) => aendere({ anbieter: neu, schluessel: "" })}
            options={[
              { value: "sumup", label: "SumUp" },
              { value: "stripe", label: "Stripe" },
            ]}
          />
          <p className="small muted" style={{ margin: 0 }}>
            {HINWEIS[anbieter]}
          </p>
          <Field
            label="API-Schlüssel"
            hint={
              anbieter === "sumup"
                ? "Beginnt mit sup_sk_. Du legst ihn bei SumUp unter „Entwickler“ an."
                : "Am besten ein eingeschränkter (rk_) mit Schreibrecht für PaymentIntents und Terminal."
            }
            error={pruefung.error("schluessel")}
          >
            {(feld) => (
              <input
                {...feld}
                type="password"
                autoComplete="off"
                required
                value={zugang.schluessel}
                onChange={(e) => aendere({ schluessel: e.target.value })}
              />
            )}
          </Field>
          {anbieter === "sumup" && (
            <Field label="Händlernummer" hint="Steht bei SumUp im Profil, etwa MH4H92C7." error={pruefung.error("haendler")}>
              {(feld) => (
                <input
                  {...feld}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={zugang.haendler}
                  onChange={(e) => aendere({ haendler: e.target.value })}
                />
              )}
            </Field>
          )}
          {geraete && geraete.length > 0 && (
            <Optionsfelder
              label="Gerät"
              value={geraet}
              onChange={setGeraet}
              options={geraete.map((g) => ({ value: g.id, label: g.hinweis ? `${g.name} (${g.hinweis})` : g.name }))}
            />
          )}
          {geraete?.length === 0 && (
            <p className="banner banner-info" role="status">
              {anbieter === "sumup"
                ? "An deinem Konto ist noch kein Gerät gekoppelt."
                : "In deinem Stripe-Konto steht noch kein Gerät. Leg es dort unter „Terminal“ an und such noch einmal."}
            </p>
          )}
        </fieldset>
      </form>
      {geraete && anbieter === "sumup" && <Koppeln zugang={zugang} onGekoppelt={zeige} />}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Abbrechen
        </button>
        {geraete?.length !== 0 && (
          <button type="submit" form="lk-karte" className="btn btn-primary" disabled={busy}>
            {busy ? "Einen Moment …" : geraete ? "Verbinden" : "Geräte suchen"}
          </button>
        )}
      </div>
    </>
  );
}

/** SumUp koppelt ein Gerät mit einem Code, der fünf Minuten auf seinem Bildschirm steht */
function Koppeln({ zugang, onGekoppelt }: { zugang: Zugang; onGekoppelt: (geraete: Geraete) => void }) {
  const kopple = useServerFn(koppleKartengeraetFn);
  const { busy, notice, run } = useAction();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const pruefung = useSubmitCheck({
    code: /^[A-Za-z0-9]{8,9}$/.test(code.trim()) ? null : "Der Code auf dem Gerät hat acht oder neun Zeichen.",
    name: name.trim() ? null : "Gib dem Gerät einen Namen.",
  });
  return (
    <form
      ref={pruefung.form}
      noValidate
      className="stack"
      aria-label="Neues Gerät koppeln"
      onSubmit={(event) => {
        event.preventDefault();
        if (pruefung.check()) void run(async () => onGekoppelt(await kopple({ data: { zugang: fuerServer(zugang), code, name } })));
      }}
    >
      <p style={{ margin: 0 }}>Neues Gerät: Öffne am Solo „Verbindungen“, dann „API“ und „Verbinden“. Der Code gilt fünf Minuten.</p>
      <div className="lk-filter">
        <Field label="Code vom Gerät" error={pruefung.error("code")}>
          {(feld) => (
            <input
              {...feld}
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={9}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          )}
        </Field>
        <Field label="Name des Geräts" error={pruefung.error("name")}>
          {(feld) => <input {...feld} type="text" maxLength={50} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </div>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Wird gekoppelt …" : "Koppeln"}
        </button>
      </div>
    </form>
  );
}
