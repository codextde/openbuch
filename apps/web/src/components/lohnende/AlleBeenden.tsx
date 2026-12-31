import { datumText } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { beendeAlleFn } from "../../server/functions/lohn-ende.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { KartenKopf } from "../lohn/KartenKopf.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import type { Person } from "./EndeDialog.tsx";

/** Mehrere Beschäftigungen mit demselben letzten Tag beenden, alle oder keine */
export function AlleBeenden({ personen }: { personen: Person[] }) {
  const router = useRouter();
  const beenden = useServerFn(beendeAlleFn);
  const { busy, notice, run } = useAction();
  const [ohne, setOhne] = useState<readonly string[]>([]);
  const [austritt, setAustritt] = useState("");
  const [grund, setGrund] = useState("");
  const offen = personen.filter((p) => p.austritt === null);
  const gewaehlt = offen.filter((p) => !ohne.includes(p.id));
  const pruefung = useSubmitCheck({ austritt: austritt ? null : "Trag den letzten Tag ein." }, { feldregeln: true });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(
      async () => {
        await beenden({ data: gewaehlt.map((p) => ({ id: p.id, austritt, grund })) });
        await router.invalidate({ sync: true });
      },
      gewaehlt.length === 1 ? "Das Ende ist eingetragen." : `Das Ende ist bei ${gewaehlt.length} Personen eingetragen.`,
    );
  }
  return (
    <section className="card stack" aria-labelledby="beschaeftigte-heading">
      <KartenKopf id="beschaeftigte-heading" titel="Wer noch beschäftigt ist" />
      {personen.length === 0 && (
        <p className="muted" style={{ margin: 0 }}>
          Niemand.
        </p>
      )}
      {personen.some((p) => p.austritt !== null) && (
        <ul className="lohn-verlauf">
          {personen
            .filter((p) => p.austritt !== null)
            .map((p) => (
              <li key={p.id}>
                <div>
                  <strong>
                    <Link to="/lohn/mitarbeiter/$id" params={{ id: p.id }}>
                      {p.name}
                    </Link>
                  </strong>
                  <p className="small">Endet am {datumText(p.austritt!)}</p>
                </div>
              </li>
            ))}
        </ul>
      )}
      {offen.length > 0 && (
        <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
          <fieldset className="stack">
            <legend>Beschäftigung beenden</legend>
            {offen.map((p) => (
              <label key={p.id} className="checkbox">
                <input
                  type="checkbox"
                  checked={!ohne.includes(p.id)}
                  onChange={(e) => setOhne((alt) => (e.target.checked ? alt.filter((id) => id !== p.id) : [...alt, p.id]))}
                />
                {p.name}
              </label>
            ))}
          </fieldset>
          <div className="form-row cols-2">
            <Field label="Letzter Tag der Beschäftigung" error={pruefung.error("austritt")}>
              {(control) => <DatumFeld {...control} value={austritt} onChange={setAustritt} />}
            </Field>
            <Field label="Grund (optional)">
              {(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={200} autoComplete="off" />}
            </Field>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            OpenBuch kündigt nicht. Trag das Ende erst ein, wenn Kündigung oder Aufhebungsvertrag unterschrieben sind.
          </p>
          <div className="actions">
            <button type="submit" className="btn" disabled={busy || gewaehlt.length === 0}>
              {gewaehlt.length === 1 ? "Eine Beschäftigung beenden" : `${gewaehlt.length} Beschäftigungen beenden`}
            </button>
          </div>
        </form>
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}
