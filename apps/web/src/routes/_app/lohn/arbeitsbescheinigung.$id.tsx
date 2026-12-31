import { betragText } from "@haben/core";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { WerteKarte } from "../../../components/bescheinigungen/WerteKarte.tsx";
import { KopierWert } from "../../../components/sv-meldeportal/KopierWert.tsx";
import { formatDate } from "../../../lib/format.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getArbeitsbescheinigung } from "../../../server/functions/krankmeldungen.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohn › Mitarbeiter › Arbeitsbescheinigung: Werte für die Agentur für Arbeit nach dem Austritt (docs/lohn-krankmeldung.md) */

export const Route = createFileRoute("/_app/lohn/arbeitsbescheinigung/$id")({
  loader: async ({ params }) => {
    const stand = await getArbeitsbescheinigung({ data: params.id });
    if (!stand) throw notFound();
    return stand;
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData ? `Arbeitsbescheinigung ${loaderData.person.name}` : "Arbeitsbescheinigung") }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: ArbeitsbescheinigungPage,
});

type Monate = NonNullable<Awaited<ReturnType<typeof getArbeitsbescheinigung>>>["monate"];

function MonateKarte({ monate, name }: { monate: Monate; name: string }) {
  const kurzarbeit = monate.some((m) => m.kurzarbeit);
  return (
    <section className="card stack" aria-labelledby="monate-heading">
      <h2 id="monate-heading" style={{ margin: 0 }}>
        Lohn je Monat
      </h2>
      {monate.length === 0 ? (
        <p className="small" style={{ margin: 0 }}>
          Für {name} gibt es keine festgeschriebene Abrechnung in OpenBuch. Nimm die Werte aus dem bisherigen Programm.
        </p>
      ) : (
        <>
          <p className="small muted" style={{ margin: 0 }}>
            Gefragt sind die letzten zwölf Monate, bei weniger als 150 Tagen mit Lohn zwei Jahre (§ 150 SGB III). Monate, die ein anderes Programm abgerechnet
            hat, ergänzt du von dort.
            {kurzarbeit && " Für Monate mit Kurzarbeit zählt der Lohn ohne den Ausfall (§ 151 Abs. 3 SGB III)."}
          </p>
          <table className="report-table stack-table">
            <thead>
              <tr>
                <th scope="col">Monat</th>
                <th scope="col">Beitragspflichtiges Brutto</th>
                {kurzarbeit && <th scope="col">Ohne Kurzarbeit</th>}
                <th scope="col">Einmalzahlung</th>
                <th scope="col">Tage</th>
                <th scope="col">Steuerklasse</th>
              </tr>
            </thead>
            <tbody>
              {monate.map((m) => (
                <tr key={m.name}>
                  <th scope="row" data-label="Monat">
                    {m.name}
                  </th>
                  <td data-label="Brutto">
                    <KopierWert name={`Brutto ${m.name}`} wert={betragText(m.beitragspflichtig)} />
                  </td>
                  {kurzarbeit && (
                    <td data-label="Ohne Kurzarbeit">
                      {m.kurzarbeit ? <KopierWert name={`Brutto ohne Kurzarbeit ${m.name}`} wert={betragText(m.kurzarbeit.ohneAusfall)} /> : "–"}
                    </td>
                  )}
                  <td data-label="Einmalig">{m.einmalig > 0 ? <KopierWert name={`Einmalzahlung ${m.name}`} wert={betragText(m.einmalig)} /> : "–"}</td>
                  <td data-label="Tage">{m.svTage}</td>
                  <td data-label="Steuerklasse">{m.steuerklasse}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

function ArbeitsbescheinigungPage() {
  const { person, abschnitte, monate } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> ›{" "}
            <Link to="/lohn/mitarbeiter/$id" params={{ id: person.id }}>
              {person.name}
            </Link>
          </div>
          <h1>Arbeitsbescheinigung</h1>
        </div>
      </div>
      <div className="stack">
        {abschnitte === null ? (
          <section className="card stack">
            <p style={{ margin: 0 }}>
              Die Arbeitsbescheinigung gibt es zum Ende der Beschäftigung. Trag zuerst bei{" "}
              <Link to="/lohn/mitarbeiter/$id" params={{ id: person.id }}>
                {person.name}
              </Link>{" "}
              den Austritt ein.
            </p>
          </section>
        ) : (
          <>
            <MonateKarte monate={monate} name={person.name} />
            <WerteKarte
              id="arbeitsbescheinigung-heading"
              titel="Angaben zur Beschäftigung"
              formular="Bescheinigungen für die Agentur für Arbeit (BEA)"
              pdf={`/api/lohn/arbeitsbescheinigung/${person.id}`}
              abschnitte={abschnitte}
            >
              <p className="small" style={{ margin: 0 }}>
                Du stellst sie aus, wenn {person.name} oder die Agentur für Arbeit sie verlangt, elektronisch (§§ 312, 313a SGB III). Ende der Beschäftigung ist
                der {formatDate(person.austritt!)}.
              </p>
            </WerteKarte>
          </>
        )}
      </div>
    </>
  );
}
