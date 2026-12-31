import { ERSTATTUNG_ARTEN, erstattungAbschnitte, erstattungRechnen } from "@haben/core";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import { WerteKarte } from "../../../components/bescheinigungen/WerteKarte.tsx";
import { AntragKarte } from "../../../components/erstattungen/AntragKarte.tsx";
import { BetragKarte } from "../../../components/erstattungen/BetragKarte.tsx";
import { ERSTATTUNG_STATUS } from "../../../components/erstattungen/typen.ts";
import { Status } from "../../../components/Status.tsx";
import { Formular } from "../../../components/sv-meldeportal/Formular.tsx";
import { formatDate } from "../../../lib/format.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getErstattung } from "../../../server/functions/lohn-erstattung.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohn › Erstattungen › eine Abwesenheit in einem Monat: Betrag prüfen, Werte übertragen, Antrag vermerken (docs/lohn-erstattung.md) */

export const Route = createFileRoute("/_app/lohn/erstattungen/$id")({
  validateSearch: z.object({ monat: z.string() }),
  loaderDeps: ({ search }) => ({ monat: search.monat }),
  loader: async ({ params, deps }) => {
    const stand = await getErstattung({ data: { id: params.id, monat: deps.monat } });
    if (!stand) throw notFound();
    return stand;
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData ? `Erstattung ${loaderData.name} ${loaderData.monatName}` : "Erstattung") }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: ErstattungPage,
});

function ErstattungPage() {
  const stand = Route.useLoaderData();
  const { antrag, art } = stand;
  const [fortgezahlt, setFortgezahlt] = useState(antrag?.rechnung.fortgezahlt ?? stand.fortgezahlt ?? 0);
  const [vorgabe, setVorgabe] = useState(stand.vorgabe);
  const gilt = antrag?.rechnung ?? { ...vorgabe, fortgezahlt };
  const gerechnet = erstattungRechnen(stand, gilt.fortgezahlt, gilt);
  const rechnung = { ...gerechnet, betrag: antrag?.betrag ?? gerechnet.betrag };
  const look = ERSTATTUNG_STATUS[stand.status];
  const antragKarte = <AntragKarte stand={stand} fortgezahlt={gilt.fortgezahlt} vorgabe={gilt} betrag={rechnung.betrag} />;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › <Link to="/lohn/erstattungen">Erstattungen</Link>
          </div>
          <h1>
            {stand.name}, {stand.monatName}
          </h1>
          <Status {...look} detail={antrag ? `am ${formatDate(antrag.beantragtAm)}` : undefined}>
            {look.text}
          </Status>
        </div>
        <div className="actions">
          <Link to="/lohn/abwesenheiten/$id" params={{ id: stand.employeeId }} className="btn">
            Abwesenheiten
          </Link>
        </div>
      </div>
      <div className="stack">
        <BetragKarte stand={stand} fortgezahlt={gilt.fortgezahlt} vorgabe={gilt} rechnung={rechnung} setFortgezahlt={setFortgezahlt} setVorgabe={setVorgabe} />
        {antrag && antragKarte}
        {gilt.fortgezahlt > 0 && (
          <>
            <section className="card stack" aria-labelledby="gemeinsam-heading">
              <h2 id="gemeinsam-heading" style={{ margin: 0 }}>
                Firma und Person
              </h2>
              <Formular abschnitte={stand.gemeinsam} titel="h3" />
            </section>
            <WerteKarte
              id="antrag-heading"
              titel={ERSTATTUNG_ARTEN[art].titel}
              formular={ERSTATTUNG_ARTEN[art].formular}
              pdf={antrag ? `/api/lohn/erstattung/${stand.abwesenheitId}/${stand.monat}` : undefined}
              abschnitte={erstattungAbschnitte({ ...stand.basis, ...rechnung, fortgezahlt: gilt.fortgezahlt, satz: gilt.satz })}
            />
            {!antrag && antragKarte}
          </>
        )}
      </div>
    </>
  );
}
