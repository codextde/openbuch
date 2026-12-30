import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { replyFn, setAnsweredFn } from "../../server/functions/austausch.ts";
import type { getRueckfragen } from "../../server/functions/austausch.ts";
import { FRAGE_MAX, SEITEN_NAME, type Seite } from "./begriffe.ts";

export type Frage = Awaited<ReturnType<typeof getRueckfragen>>["fragen"][number];

const standVon = (frage: Frage, seite: Seite) =>
  frage.erledigtAt
    ? ({ text: "Erledigt", tone: "ok" } as const)
    : frage.wartetAuf === seite
      ? ({ text: "Wartet auf dich", tone: "warn" } as const)
      : ({ text: `Wartet auf die ${SEITEN_NAME[frage.wartetAuf!]}`, tone: "info" } as const);

/** Eine Rückfrage mit allen Nachrichten, Antwort und Erledigt-Vermerk */
export function Faden({ frage, seite, titel, onChange }: { frage: Frage; seite: Seite; titel?: React.ReactNode; onChange: () => Promise<unknown> }) {
  const reply = useServerFn(replyFn);
  const setAnswered = useServerFn(setAnsweredFn);
  const { busy, notice, run } = useAction();
  const [antwortet, setAntwortet] = useState(false);
  const stand = standVon(frage, seite);
  return (
    <article className="rueckfrage" aria-label={frage.bezugText || "Rückfrage"}>
      <div className="rueckfrage-kopf">
        {titel}
        <Status tone={stand.tone} inline>
          {stand.text}
        </Status>
      </div>
      <ol className="rueckfrage-faden">
        {frage.nachrichten.map((nachricht) => (
          <li key={nachricht.id}>
            <span className="small muted">
              {nachricht.name} · {SEITEN_NAME[nachricht.seite]} · {formatDateTime(nachricht.erstelltAt)}
            </span>
            <p>{nachricht.text}</p>
          </li>
        ))}
      </ol>
      {antwortet ? (
        <Textformular
          label={frage.wartetAuf === seite ? "Antwort" : "Ergänzung"}
          knopf="Absenden"
          onAbbrechen={() => setAntwortet(false)}
          senden={async (text) => {
            await reply({ data: { id: frage.id, text } });
            await onChange();
            setAntwortet(false);
          }}
        />
      ) : (
        <div className="actions">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setAntwortet(true)}>
            {frage.wartetAuf === seite ? "Antworten" : "Ergänzen"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await setAnswered({ data: { id: frage.id, erledigt: !frage.erledigtAt } });
                await onChange();
              })
            }
          >
            {frage.erledigtAt ? "Wieder öffnen" : "Als erledigt vermerken"}
          </button>
        </div>
      )}
      <NoticeBanner notice={notice} />
    </article>
  );
}

/** Textfeld mit Senden und Abbrechen, für Frage und Antwort */
export function Textformular({
  label,
  hint,
  knopf,
  senden,
  onAbbrechen,
}: {
  label: string;
  hint?: string;
  knopf: string;
  senden: (text: string) => Promise<void>;
  onAbbrechen: () => void;
}) {
  const [text, setText] = useState("");
  const { busy, notice, run } = useAction();
  const { form, error, check } = useSubmitCheck({ text: text.trim() ? null : "Schreib erst einen Text." });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (check()) void run(() => senden(text.trim()));
  }
  return (
    <form ref={form} className="stack" style={{ gap: 8 }} onSubmit={onSubmit} noValidate>
      <Field label={label} hint={hint} error={error("text")}>
        {(control) => <textarea {...control} autoFocus rows={3} maxLength={FRAGE_MAX} value={text} onChange={(event) => setText(event.target.value)} />}
      </Field>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onAbbrechen}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
          {knopf}
        </button>
      </div>
    </form>
  );
}
