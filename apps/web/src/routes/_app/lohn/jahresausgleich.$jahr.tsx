import { formatEuro, steuernGesamt } from "@haben/core";
import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../../components/Field.tsx";
import { FormDialog } from "../../../components/FormDialog.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Status, type StatusLook } from "../../../components/Status.tsx";
import { JahrAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { IM_KALENDERJAHR, jahrSchritt, naheJahre } from "../../../lib/jahre.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { getJahresausgleich, saveAusgleichFn } from "../../../server/functions/lohn-steuer.ts";

/* Lohn › Jahresausgleich: zu viel einbehaltene Lohnsteuer mit dem Dezember zurückgeben (§ 42b EStG, docs/lohn-jahresausgleich.md) */

export const Route = createFileRoute("/_app/lohn/jahresausgleich/$jahr")({
  loader: ({ params }) => {
    const jahr = Number(params.jahr);
    if (!Number.isInteger(jahr) || jahr < 2025 || jahr > 2100) throw notFound();
    return getJahresausgleich({ data: jahr });
  },
  head: ({ loaderData }) => ({ meta: [{ title: tabTitel(`Lohnsteuer-Jahresausgleich ${loaderData?.jahr ?? ""}`) }] }),
  component: AusgleichPage,
});

type Data = Awaited<ReturnType<typeof getJahresausgleich>>;
type Person = Data["personen"][number];

function look(p: Person): StatusLook {
  if (p.festgeschrieben) return p.festgeschrieben.mitAusgleich ? { text: "Erstattet", tone: "ok" } : { text: "Dezember ohne Ausgleich", tone: "neutral" };
  if (p.durchfuehren) return { text: "Im Dezember", tone: "ok" };
  if (p.durchfuehren === false) return { text: "Ohne Ausgleich", tone: "neutral" };
  return p.ergebnis?.ok ? { text: "Zu entscheiden", tone: "warn", emphasis: "notice" } : { text: "Nicht möglich", tone: "neutral" };
}

function Auskunft({ p }: { p: Person }) {
  if (p.festgeschrieben)
    return (
      <p className="small muted">
        {p.festgeschrieben.mitAusgleich ? `${formatEuro(p.festgeschrieben.erstattung)} mit dem Dezember ausgezahlt` : "Festgeschrieben"}
      </p>
    );
  if (p.durchfuehren === false) return <p className="small muted">{p.grund}</p>;
  if (!p.ergebnis) return <p className="small muted">In den Firmendaten fehlt das Bundesland.</p>;
  if (!p.ergebnis.ok)
    return (
      <ul className="small">
        {p.ergebnis.gruende.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </ul>
    );
  const { arbeitslohn, erhoben, jahressteuer, erstattung } = p.ergebnis;
  const zurueck = steuernGesamt(erstattung);
  return (
    <p className="small muted">
      {zurueck > 0 ? `${formatEuro(zurueck)} zurück` : "Keine Erstattung"}: Jahreslohn {formatEuro(arbeitslohn)}, einbehalten{" "}
      {formatEuro(steuernGesamt(erhoben))}, Steuer für das Jahr {formatEuro(steuernGesamt(jahressteuer))}
    </p>
  );
}

const PRUEFEN = [
  "Die Person hat nicht beantragt, den Ausgleich zu lassen.",
  "Sie bekam im Jahr kein Kurzarbeitergeld, Mutterschaftsgeld, Elterngeld, keinen Zuschuss zum Mutterschaftsgeld und keine Entschädigung nach dem Infektionsschutzgesetz.",
  "Sie hatte keinen Lohn aus dem Ausland, der nach einem Abkommen oder dem Auslandstätigkeitserlass steuerfrei war.",
];

function Dialog({ person, jahr, onClose }: { person: Person; jahr: number; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveAusgleichFn);
  const { busy, notice, run } = useAction();
  const [durchfuehren, setDurchfuehren] = useState(person.durchfuehren ?? true);
  const [bestaetigt, setBestaetigt] = useState(person.durchfuehren === true);
  const [grund, setGrund] = useState(person.grund);
  const pruefung = useSubmitCheck({
    bestaetigt: durchfuehren && !bestaetigt ? "Bestätige die drei Punkte. Trifft einer nicht zu, darf die Firma den Ausgleich nicht machen." : null,
    grund: !durchfuehren && !grund.trim() ? "Schreib dazu, warum es keinen Ausgleich gibt." : null,
  });
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({ data: { employeeId: person.id, jahr, durchfuehren, bestaetigt, grund: durchfuehren ? "" : grund } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }
  const fehler = pruefung.error("bestaetigt");
  return (
    <FormDialog open title={`Jahresausgleich ${jahr}: ${person.name}`} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field label="Entscheidung">
          {(control) => (
            <select {...control} value={durchfuehren ? "ja" : "nein"} onChange={(e) => setDurchfuehren(e.target.value === "ja")}>
              <option value="ja">Mit dem Dezember erstatten</option>
              <option value="nein">Nicht durchführen</option>
            </select>
          )}
        </Field>
        {durchfuehren ? (
          <>
            <ul className="small" style={{ margin: 0, paddingLeft: 20 }}>
              {PRUEFEN.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={bestaetigt}
                aria-invalid={fehler ? true : undefined}
                aria-describedby={fehler ? "ausgleich-fehler" : undefined}
                onChange={(e) => setBestaetigt(e.target.checked)}
              />
              Alle drei Punkte treffen zu
            </label>
            {fehler && (
              <p id="ausgleich-fehler" className="field-error" style={{ margin: 0 }}>
                {fehler}
              </p>
            )}
          </>
        ) : (
          <Field label="Grund" hint="Für deine Unterlagen, etwa „auf Antrag“ oder „bekam Elterngeld“" error={pruefung.error("grund")}>
            {(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={300} autoComplete="off" />}
          </Field>
        )}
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

function AusgleichPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const darf = useRecht("lohn");
  const [offen, setOffen] = useState<Person | null>(null);
  const { jahr } = data;
  const zurueck = jahr > 2025 ? jahrSchritt(jahr, -1, IM_KALENDERJAHR) : null;
  const vor = jahrSchritt(jahr, 1, IM_KALENDERJAHR);
  const link = (ziel: number) => ({ to: "/lohn/jahresausgleich/$jahr", params: { jahr: String(ziel) } }) as const;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › Jahresausgleich
          </div>
          <h1>Lohnsteuer-Jahresausgleich {jahr}</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl
            label="Jahr wählen"
            zurueck={zurueck ? { label: zurueck.label, link: link(jahr - 1) } : null}
            vor={vor ? { label: vor.label, link: link(jahr + 1) } : null}
          >
            <JahrAuswahl
              jahr={jahr}
              jahre={naheJahre(jahr).filter((j) => j >= 2025)}
              onWahl={(j) => void navigate({ to: "/lohn/jahresausgleich/$jahr", params: { jahr: String(j) } })}
            />
          </Zeitraumwahl>
        </div>
      </div>
      <div className="stack">
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Schwankt der Lohn, behält die Firma übers Jahr zu viel Lohnsteuer ein. Mit der Abrechnung für Dezember gibt sie den Unterschied zurück (§ 42b EStG).
          Eine Nachzahlung entsteht dabei nie. Wer hier leer ausgeht, holt sich zu viel gezahlte Steuer mit der Einkommensteuererklärung.
        </p>
        {data.pflicht && (
          <div className="banner" role="note">
            <Icon name="info" />
            <span>
              Am 31. Dezember sind {data.beschaeftigte} Personen beschäftigt. Ab zehn muss die Firma den Ausgleich für alle machen, bei denen er erlaubt ist.
            </span>
          </div>
        )}
        <section className="card stack" aria-labelledby="ausgleich-personen">
          <h2 id="ausgleich-personen" style={{ margin: 0 }}>
            Mitarbeiter am 31. Dezember
          </h2>
          {data.personen.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              Am 31. Dezember {jahr} ist niemand beschäftigt.
            </p>
          ) : (
            <ul className="lohn-verlauf">
              {data.personen.map((p) => (
                <li key={p.id}>
                  <div>
                    <strong>{p.name}</strong>
                    <Auskunft p={p} />
                  </div>
                  <div className="actions">
                    <Status {...look(p)}>{look(p).text}</Status>
                    {darf && !p.festgeschrieben && (p.ergebnis?.ok || p.durchfuehren !== null) && (
                      <button type="button" className="btn btn-sm" onClick={() => setOffen(p)}>
                        {p.durchfuehren === null ? "Entscheiden" : "Ändern"}
                        <span className="visually-hidden">: {p.name}</span>
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {offen && <Dialog key={offen.id} person={offen} jahr={jahr} onClose={() => setOffen(null)} />}
    </>
  );
}
