import { currentMonth, currentYear, monatsgrenzen, tageText, tageVon } from "@haben/core";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import { AbwesenheitDialog } from "../../../../components/abwesenheiten/AbwesenheitDialog.tsx";
import { zelle } from "../../../../components/abwesenheiten/kalender.ts";
import { KalenderTabelle, Legende } from "../../../../components/abwesenheiten/KalenderTabelle.tsx";
import { ZuKorrigieren } from "../../../../components/abwesenheiten/ZuKorrigieren.tsx";
import { JahrAuswahl, MonatAuswahl, Zeitraumwahl } from "../../../../components/Zeitraumwahl.tsx";
import { useRecht } from "../../../../openbuch/rechte/use-recht.tsx";
import { IM_KALENDERJAHR, naheJahre, zeitraumSchritt } from "../../../../lib/jahre.ts";
import { tabTitel } from "../../../../lib/tab-titel.ts";
import { getTeamKalender } from "../../../../server/functions/lohn-abwesenheiten.ts";

/* Lohn › Abwesenheiten: der Monat aller Beschäftigten und was zu erledigen ist (docs/lohn-abwesenheiten.md) */

export const Route = createFileRoute("/_app/lohn/abwesenheiten/")({
  validateSearch: z.object({
    jahr: z.optional(z.int().check(z.minimum(2000), z.maximum(2100))),
    monat: z.optional(z.int().check(z.minimum(1), z.maximum(12))),
  }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr ?? currentYear(), monat: search.monat ?? currentMonth().month }),
  loader: ({ deps }) => getTeamKalender({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Abwesenheiten") }] }),
  component: TeamPage,
});

type Data = Awaited<ReturnType<typeof getTeamKalender>>;

function MonatWahl({ data }: { data: Data }) {
  const navigate = useNavigate();
  const zeitraum = { jahr: data.jahr, code: data.monat };
  const [zurueck, vor] = [zeitraumSchritt(zeitraum, -1, IM_KALENDERJAHR), zeitraumSchritt(zeitraum, 1, IM_KALENDERJAHR)];
  const link = (s: NonNullable<typeof vor>) => ({
    label: s.label,
    link: { to: "/lohn/abwesenheiten" as const, search: { jahr: s.ziel.jahr, monat: s.ziel.code } },
  });
  const gehe = (jahr: number, monat: number) => void navigate({ to: "/lohn/abwesenheiten", search: { jahr, monat } });
  return (
    <Zeitraumwahl label="Monat wählen" zurueck={zurueck && link(zurueck)} vor={vor && link(vor)}>
      <MonatAuswahl monat={data.monat} onWahl={(monat) => gehe(data.jahr, monat)} />
      <JahrAuswahl jahr={data.jahr} jahre={naheJahre(data.jahr)} onWahl={(jahr) => gehe(jahr, data.monat)} />
    </Zeitraumwahl>
  );
}

function Kalender({ data }: { data: Data }) {
  const { erster, letzter } = monatsgrenzen(data.jahr, data.monat);
  const tage = tageVon(erster, letzter);
  const feiertage = new Map(data.feiertage.map((f) => [f.tag, f.name]));
  return (
    <section className="card stack" aria-labelledby="kalender-heading">
      <h2 id="kalender-heading" style={{ margin: 0 }}>
        {data.name}
      </h2>
      {data.personen.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          In diesem Monat ist niemand beschäftigt.
        </p>
      ) : (
        <>
          <KalenderTabelle
            label={`Abwesenheiten ${data.name}`}
            kopf="Name"
            ende="Urlaub frei"
            zeilen={data.personen.map((p) => ({
              key: p.id,
              kopf: (
                <Link to="/lohn/abwesenheiten/$id" params={{ id: p.id }}>
                  {p.name}
                </Link>
              ),
              zellen: tage.map((tag) => zelle(tag, p, feiertage)),
              ende: p.frei === null ? "" : `${tageText(p.frei)} Tage`,
            }))}
          />
          <Legende arten={data.personen.flatMap((p) => p.abwesenheiten.map((a) => a.art))} />
        </>
      )}
      {data.feiertage.length > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Feiertage: {data.feiertage.map((f) => `${f.tag.slice(8)}.${f.tag.slice(5, 7)}. ${f.name}`).join(", ")}. Feiertage deiner Gemeinde wählst du unter{" "}
          <Link to="/einstellungen" search={{ bereich: "lohn" }}>
            Einstellungen › Lohn
          </Link>
          .
        </p>
      )}
    </section>
  );
}

function Aufgaben({ data }: { data: Data }) {
  if (data.aufgaben.length === 0 && data.ohneHinweis.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="aufgaben-heading">
      <h2 id="aufgaben-heading" style={{ margin: 0 }}>
        Zu erledigen
      </h2>
      <ul className="lohn-verlauf">
        {data.aufgaben.map((a) => (
          <li key={`${a.employeeId}${a.abwesenheitId ?? ""}`}>
            <p className="small">{a.text}</p>
            {a.abwesenheitId ? (
              <Link to="/lohn/krankmeldung/$id" params={{ id: a.abwesenheitId }} className="btn btn-sm">
                Öffnen<span className="visually-hidden">: Krankmeldung von {a.name}</span>
              </Link>
            ) : (
              <Link to="/lohn/abwesenheiten/$id" params={{ id: a.employeeId }} className="btn btn-sm">
                Öffnen<span className="visually-hidden">: {a.name}</span>
              </Link>
            )}
          </li>
        ))}
        {data.ohneHinweis.length > 0 && (
          <li>
            <div>
              <p className="small">
                Resturlaub verfällt nur, wenn du die Person im selben Jahr darauf hingewiesen hast (BAG 9 AZR 423/16). Der Hinweis fehlt bei:
              </p>
              <p className="small">
                {data.ohneHinweis.map((p, i) => (
                  <span key={p.id}>
                    {i > 0 && ", "}
                    <Link to="/lohn/abwesenheiten/$id" params={{ id: p.id }}>
                      {p.name}
                    </Link>{" "}
                    ({p.tage} Tage)
                  </span>
                ))}
              </p>
            </div>
          </li>
        )}
      </ul>
    </section>
  );
}

function TeamPage() {
  const data = Route.useLoaderData();
  const darf = useRecht("lohn");
  const [offen, setOffen] = useState(false);
  const [monate, setMonate] = useState<string[]>([]);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › Abwesenheiten
          </div>
          <h1>Abwesenheiten</h1>
        </div>
        <div className="actions">
          <MonatWahl data={data} />
          {darf && data.personen.length > 0 && (
            <button type="button" className="btn btn-primary" onClick={() => setOffen(true)}>
              Abwesenheit eintragen
            </button>
          )}
        </div>
      </div>
      <div className="stack">
        <ZuKorrigieren monate={monate} />
        <Kalender data={data} />
        <Aufgaben data={data} />
      </div>
      {offen && (
        <AbwesenheitDialog
          personen={data.personen.map((p) => ({ ...p, eintraege: p.krankheiten }))}
          eintrag={null}
          onClose={() => setOffen(false)}
          onFertig={setMonate}
        />
      )}
    </>
  );
}
