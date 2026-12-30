import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { useAction } from "../../lib/use-action.ts";
import { type getKanzlei, saveEmpfehlungFn } from "../../server/functions/austausch.ts";
import { useIstKanzlei } from "../rechte/use-recht.tsx";
import { EMPFEHLUNG_STEUER, EMPFEHLUNG_ZEITRAEUME, EMPFEHLUNGEN, type Empfehlung, type EmpfehlungSteuer, type EmpfehlungZeitraum } from "./begriffe.ts";
import { EmpfehlungHinweis } from "./EmpfehlungHinweis.tsx";

const optionen = (werte: Record<string, string>, ohne: string) => [
  { value: "", label: ohne },
  ...Object.entries(werte).map(([value, label]) => ({ value, label })),
];

/** Die Kanzlei legt fest, welchen Export sie haben möchte; dem Mandanten ist er dann im Download vorgewählt */
export function EmpfehlungCard({ kanzlei }: { kanzlei: Awaited<ReturnType<typeof getKanzlei>> }) {
  const router = useRouter();
  const save = useServerFn(saveEmpfehlungFn);
  const { busy, notice, run } = useAction();
  const [art, setArt] = useState<Empfehlung | "">(kanzlei.empfehlung ?? "");
  const [zeitraum, setZeitraum] = useState<EmpfehlungZeitraum | "">(kanzlei.empfehlungZeitraum ?? "");
  const [steuer, setSteuer] = useState<EmpfehlungSteuer | "">(kanzlei.empfehlungSteuer ?? "");
  const [notiz, setNotiz] = useState(kanzlei.empfehlungNotiz);
  if (!useIstKanzlei()) return <EmpfehlungHinweis empfehlung={kanzlei} />;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await save({ data: { empfehlung: art || null, zeitraum: zeitraum || null, steuer: steuer || null, notiz } });
      await router.invalidate();
    }, "Empfehlung gespeichert.");
  }

  return (
    <form noValidate className="card" onSubmit={onSubmit} aria-labelledby="empfehlung-heading">
      <h2 id="empfehlung-heading">Empfehlung für den Export</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Was du von diesem Mandanten brauchst. Er sieht es beim Export, der Buchungsstapel ist dort so vorgewählt.
      </p>
      <div className="form-grid">
        <Field label="Datei">
          {(control) => (
            <Select {...control} value={art} options={optionen(EMPFEHLUNGEN, "Keine Empfehlung")} onChange={(value) => setArt(value as Empfehlung | "")} />
          )}
        </Field>
        {art && (
          <Field label="Wie oft">
            {(control) => (
              <Select
                {...control}
                value={zeitraum}
                options={optionen(EMPFEHLUNG_ZEITRAEUME, "Offen")}
                onChange={(value) => setZeitraum(value as EmpfehlungZeitraum | "")}
              />
            )}
          </Field>
        )}
        {art === "datev" && (
          <Field label="Umsatzsteuer">
            {(control) => (
              <Select
                {...control}
                value={steuer}
                options={optionen(EMPFEHLUNG_STEUER, "Offen")}
                onChange={(value) => setSteuer(value as EmpfehlungSteuer | "")}
              />
            )}
          </Field>
        )}
      </div>
      {art && (
        <Field label="Hinweis an den Mandanten">
          {(control) => <textarea {...control} rows={2} maxLength={500} value={notiz} onChange={(event) => setNotiz(event.target.value)} />}
        </Field>
      )}
      <div className="actions">
        <button type="submit" className="btn" disabled={busy}>
          Speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
