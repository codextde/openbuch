import { amountError, formatDecimal, parseEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getSendeneinstellung, speichereSendeneinstellungFn } from "../../server/functions/zahlungsauftraege.ts";

type Data = Awaited<ReturnType<typeof getSendeneinstellung>>;

/** Schalter für das Senden über FinTS; aus, bis der Inhaber ihn einschaltet */
export function Sendeeinstellung({ data }: { data: Data }) {
  const router = useRouter();
  const speichern = useServerFn(speichereSendeneinstellungFn);
  const { busy, notice, run } = useAction();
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
      await speichern({ data: { aktiv, selbstBetrieben: selbst, zweitePersonAb: aktiv ? cent : data.zweitePersonAb } });
      await router.invalidate();
    }, "Gespeichert.");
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
                    ? "Braucht einen zweiten Zugang mit der Rolle Inhaber."
                    : "Ab dieser Summe je Auftrag sendet jemand anderes als die Person, die ihn angelegt hat. Leer: nie."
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
                Senden darf nur, wer die Rolle Inhaber hat. Was deine Bank annimmt, steht unter{" "}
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
