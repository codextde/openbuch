import { amountError, formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { entscheideGrenzeFn, type getSendeneinstellung, speichereSendeneinstellungFn } from "../../server/functions/zahlungsauftraege.ts";

type Data = Awaited<ReturnType<typeof getSendeneinstellung>>;

/** Schalter für das Senden über FinTS; aus, bis der Inhaber ihn einschaltet */
export function Sendeeinstellung({ data, ich }: { data: Data; ich: string }) {
  const router = useRouter();
  const speichern = useServerFn(speichereSendeneinstellungFn);
  const { busy, notice, setNotice, run } = useAction();
  const [aktiv, setAktiv] = useState(data.aktiv);
  const [selbst, setSelbst] = useState(data.aktiv);
  const [grenze, setGrenze] = useState(data.zweitePersonAb === null ? "" : formatDecimal(data.zweitePersonAb));
  const cent = grenze.trim() === "" ? null : parseEuro(grenze);
  const { form, error, check } = useSubmitCheck({
    selbst: aktiv && !selbst ? "Bestätige es, sonst bleibt das Senden aus." : null,
    grenze: aktiv && grenze.trim() !== "" && (cent === null || cent <= 0) ? amountError("einen Betrag über 0") : null,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      const { beantragt } = await speichern({ data: { aktiv, selbstBetrieben: selbst, zweitePersonAb: aktiv ? cent : data.zweitePersonAb } });
      await router.invalidate();
      setNotice({ tone: "ok", text: beantragt ? "Gespeichert. Die neue Grenze gilt erst, wenn ein anderer Inhaber zustimmt." : "Gespeichert." });
    });
  }

  return (
    <section className="card" aria-label="Direkt an die Bank senden">
      <h2 style={{ margin: 0, fontSize: 16 }}>Direkt an die Bank senden</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        OpenBuch sendet Überweisungen dann über FinTS an deine Bank, und du gibst sie mit PIN und TAN frei. Ohne deine Freigabe geht nichts hinaus. Das ist
        echtes Geld: Eine freigegebene Überweisung lässt sich meist nicht zurückholen. Ausgeschaltet erzeugt OpenBuch nur Dateien zum Hochladen.
      </p>
      {!data.fints ? (
        <p className="muted" style={{ margin: 0 }}>
          Auf diesem Server ist FinTS nicht eingerichtet. Wer ihn betreibt, trägt dafür die eigene Registrierungsnummer der Deutschen Kreditwirtschaft ein.
        </p>
      ) : (
        <form ref={form} noValidate onSubmit={onSubmit} aria-label="Direkt an die Bank senden" className="stack" style={{ gap: 12 }}>
          {data.antrag && <Grenzantrag antrag={data.antrag} bisher={data.zweitePersonAb} ich={ich} />}
          <label className="checkbox">
            <input type="checkbox" checked={aktiv} onChange={(e) => setAktiv(e.target.checked)} />
            Überweisungen über FinTS senden
          </label>
          {aktiv && (
            <>
              <div className="checkbox-hinted">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={selbst}
                    aria-invalid={error("selbst") ? true : undefined}
                    aria-describedby="senden-selbst"
                    onChange={(e) => setSelbst(e.target.checked)}
                  />
                  Ich betreibe OpenBuch für mein eigenes Unternehmen
                </label>
                <span id="senden-selbst" className={error("selbst") ? "field-error" : "field-hint"}>
                  {error("selbst")} Wer OpenBuch für andere betreibt, darf das Senden nicht einschalten: Zahlungen für andere auszulösen, braucht eine Erlaubnis
                  der BaFin (§ 10 ZAG).
                </span>
              </div>
              <Field
                label="Zweite Person ab Betrag in € (optional)"
                hint={
                  data.personen < 2
                    ? "Braucht einen zweiten Zugang, der senden darf."
                    : "Ab dieser Summe sendet jemand anderes als die Person, die den Auftrag angelegt hat. Es zählt, was eine Person in 24 Stunden anlegt; Daueraufträge immer. Anheben oder aufheben geht nur mit Zustimmung eines zweiten Inhabers. Leer: nie."
                }
                error={error("grenze")}
              >
                {(control) => (
                  <input
                    {...control}
                    inputMode="decimal"
                    className="num"
                    autoComplete="off"
                    style={{ maxWidth: 200 }}
                    disabled={data.personen < 2 && data.zweitePersonAb === null}
                    value={grenze}
                    onChange={(e) => setGrenze(e.target.value)}
                  />
                )}
              </Field>
              <p className="small muted" style={{ margin: 0 }}>
                Senden dürfen Inhaber und wer das Recht „Überweisungen und Lastschriften“ zum Bearbeiten hat, jeweils bis 15 Minuten nach der Anmeldung. Was
                deine Bank annimmt, steht unter{" "}
                <Link to="/einstellungen" search={{ bereich: "bank" }}>
                  Einstellungen › Bank
                </Link>
                .
              </p>
            </>
          )}
          <NoticeBanner notice={notice} />
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Speichern
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Die beantragte höhere Grenze; zustimmen kann nur ein anderer Inhaber */
function Grenzantrag({ antrag, bisher, ich }: { antrag: NonNullable<Data["antrag"]>; bisher: number | null; ich: string }) {
  const router = useRouter();
  const entscheiden = useServerFn(entscheideGrenzeFn);
  const { busy, notice, run } = useAction();
  const eigener = antrag.von === ich;
  const setze = (zustimmen: boolean) =>
    void run(async () => {
      await entscheiden({ data: { zustimmen, zweitePersonAb: antrag.zweitePersonAb } });
      await router.invalidate();
    });
  return (
    <section className="banner banner-warn stack" style={{ gap: 8 }} aria-label="Antrag zur zweiten Person">
      <span>
        {eigener ? "Du möchtest" : `${antrag.name} möchte`}{" "}
        {antrag.zweitePersonAb === null ? "ohne zweite Person senden lassen" : `die zweite Person erst ab ${formatEuro(antrag.zweitePersonAb)} verlangen`},
        beantragt am {formatDateTime(antrag.am)}. Bis {eigener ? "ein anderer Inhaber zustimmt" : "du zustimmst"}, gilt{" "}
        {bisher === null ? "keine Grenze" : `die Grenze von ${formatEuro(bisher)}`}.
      </span>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setze(false)}>
          {eigener ? "Zurückziehen" : "Ablehnen"}
        </button>
        {!eigener && (
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => setze(true)}>
            Zustimmen
          </button>
        )}
      </div>
    </section>
  );
}
