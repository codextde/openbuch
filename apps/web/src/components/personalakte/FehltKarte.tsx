import type { AkteArt } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { fehltBewusstFn, vermerkEntfernenFn } from "../../server/functions/personalakte.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { TrimmedList } from "../TrimmedList.tsx";
import type { Stand } from "./akte.ts";

type Person = Stand["personen"][number];
type Fehlend = Person["fehlend"][number];

/** Was in den Akten fehlt: über alle Personen je eine Zeile, für eine Person jede Unterlage mit Grund */
export function FehltKarte({
  personen,
  person,
  darf,
  onAblegen,
}: {
  personen: Person[];
  person: string | undefined;
  darf: boolean;
  onAblegen: (person: string, art: AkteArt) => void;
}) {
  const eine = personen.find((p) => p.id === person);
  if (eine) return <EinePerson p={eine} darf={darf} onAblegen={(art) => onAblegen(eine.id, art)} />;
  const offen = personen.map((p) => ({ ...p, offen: p.fehlend.filter((f) => !f.vermerk) })).filter((p) => p.offen.length > 0);
  if (offen.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="fehlt-heading">
      <h2 id="fehlt-heading" style={{ margin: 0 }}>
        Fehlende Unterlagen
      </h2>
      <div>
        <TrimmedList
          items={offen}
          noun="Personen"
          title="Fehlende Unterlagen"
          renderItem={(p) => (
            <div key={p.id} className="akte-zeile">
              <div>
                <strong>{p.name}</strong>
                <p className="small">{p.offen.map((f) => f.label).join(", ")}</p>
              </div>
              <Link to="/lohn/personalakte" search={{ person: p.id }} className="btn btn-sm">
                Öffnen<span className="visually-hidden">: Akte von {p.name}</span>
              </Link>
            </div>
          )}
        />
      </div>
    </section>
  );
}

function EinePerson({ p, darf, onAblegen }: { p: Person; darf: boolean; onAblegen: (art: AkteArt) => void }) {
  const router = useRouter();
  const entfernen = useServerFn(vermerkEntfernenFn);
  const { busy, notice, run } = useAction();
  const [vermerk, setVermerk] = useState<Fehlend | null>(null);
  return (
    <section className="card stack" aria-labelledby="fehlt-heading">
      <h2 id="fehlt-heading" style={{ margin: 0 }}>
        Fehlende Unterlagen
      </h2>
      <NoticeBanner notice={notice} />
      {p.fehlend.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Alles da, was für {p.name} nötig ist.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {p.fehlend.map((f) => (
            <li key={f.art}>
              <div>
                <strong>{f.label}</strong>
                <p className="small muted">{f.vermerk ? `Fehlt bewusst: ${f.vermerk.notiz}` : f.grund}</p>
              </div>
              {darf &&
                (f.vermerk ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await entfernen({ data: { id: f.vermerk!.id } });
                        await router.invalidate({ sync: true });
                      })
                    }
                  >
                    Wieder anmahnen<span className="visually-hidden">: {f.label}</span>
                  </button>
                ) : (
                  <div className="actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setVermerk(f)}>
                      Fehlt bewusst<span className="visually-hidden">: {f.label}</span>
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => onAblegen(f.art)}>
                      Ablegen<span className="visually-hidden">: {f.label}</span>
                    </button>
                  </div>
                ))}
            </li>
          ))}
        </ul>
      )}
      {vermerk && <VermerkDialog person={p} fehlend={vermerk} onClose={() => setVermerk(null)} />}
    </section>
  );
}

function VermerkDialog({ person, fehlend, onClose }: { person: Person; fehlend: Fehlend; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(fehltBewusstFn);
  const { busy, notice, run } = useAction();
  const [notiz, setNotiz] = useState("");
  const pruefung = useSubmitCheck({ notiz: notiz.trim().length < 3 ? "Sag kurz, wo das Dokument liegt oder warum es fehlt." : null });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({ data: { employeeId: person.id, art: fehlend.art, notiz } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }
  return (
    <FormDialog open title={`${fehlend.label} fehlt bewusst`} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field label="Warum?" hint="Etwa „liegt beim Lohnbüro“ oder „mündlicher Vertrag, Niederschrift folgt“" error={pruefung.error("notiz")}>
          {(control) => <input {...control} value={notiz} onChange={(e) => setNotiz(e.target.value)} maxLength={200} autoComplete="off" />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
