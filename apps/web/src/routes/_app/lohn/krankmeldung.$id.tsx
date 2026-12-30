import { ABWESENHEITSARTEN } from "@haben/core";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { zeitText } from "../../../components/abwesenheiten/kalender.ts";
import { KrankmeldungKarte, VerdienstHinweis, VorerkrankungHinweis } from "../../../components/bescheinigungen/KrankmeldungKarte.tsx";
import { WerteKarte } from "../../../components/bescheinigungen/WerteKarte.tsx";
import { Formular } from "../../../components/sv-meldeportal/Formular.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { getKrankheit } from "../../../server/functions/krankmeldungen.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohn › Abwesenheiten › Krankheit: Krankmeldung abfragen, Vorerkrankungen und Verdienstbescheinigung (docs/lohn-krankmeldung.md) */

export const Route = createFileRoute("/_app/lohn/krankmeldung/$id")({
  loader: async ({ params }) => {
    const stand = await getKrankheit({ data: params.id });
    if (!stand) throw notFound();
    return stand;
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData ? `Bescheinigungen ${loaderData.person.name}` : "Bescheinigungen") }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: KrankmeldungPage,
});

function KrankmeldungPage() {
  const stand = Route.useLoaderData();
  const darf = useRecht("lohn");
  const { person, abwesenheit: a, blaetter, anlass, eau } = stand;
  const pdf = `/api/lohn/krankmeldung/${a.id}`;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › <Link to="/lohn/abwesenheiten">Abwesenheiten</Link> ›{" "}
            <Link to="/lohn/abwesenheiten/$id" params={{ id: person.id }}>
              {person.name}
            </Link>
          </div>
          <h1>
            {ABWESENHEITSARTEN[a.art].label} {zeitText(a)}
          </h1>
        </div>
      </div>
      <div className="stack">
        {anlass === "krank" && <KrankmeldungKarte stand={stand} darf={darf} />}
        <section className="card stack" aria-labelledby="gemeinsam-heading">
          <h2 id="gemeinsam-heading" style={{ margin: 0 }}>
            Firma und Person
          </h2>
          <p className="small muted" style={{ margin: 0 }}>
            Diese Angaben gehören in jedes Formular unten.
          </p>
          <Formular abschnitte={stand.gemeinsam} titel="h3" />
        </section>
        {anlass === "krank" && !person.privat && eau.stand !== "unnoetig" && (
          <WerteKarte
            id="abfrage-heading"
            titel="Krankmeldung abfragen"
            formular="Arbeitsunfähigkeit (eAU)"
            pdf={`${pdf}/krankmeldung`}
            abschnitte={blaetter.krankmeldung}
          />
        )}
        {stand.frueher.length > 0 && !person.ggf && (
          <WerteKarte
            id="vorerkrankungen-heading"
            titel="Vorerkrankungen abfragen"
            formular="Entgeltersatzleistungen (EEL), Vorerkrankungen"
            pdf={`${pdf}/vorerkrankungen`}
            abschnitte={blaetter.vorerkrankungen}
          >
            <VorerkrankungHinweis stand={stand} />
          </WerteKarte>
        )}
        <WerteKarte id="verdienst-heading" titel={stand.titel} formular={stand.formular} pdf={`${pdf}/verdienst`} abschnitte={blaetter.verdienst}>
          <VerdienstHinweis stand={stand} />
        </WerteKarte>
      </div>
    </>
  );
}
