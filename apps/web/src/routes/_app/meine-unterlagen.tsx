import { formatEuro } from "@haben/core";
import { createFileRoute } from "@tanstack/react-router";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { formatDate } from "../../lib/format.ts";
import { formatMonthLabel, formatMonthValue } from "../../lib/month-picker.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { getMeineUnterlagen } from "../../server/functions/meine-unterlagen.ts";
import reportStyles from "../../styles/auswertungen.css?url";

/** Eigene Entgeltabrechnungen, Lohnsteuerbescheinigungen und Meldungen zur Sozialversicherung; welcher Mitarbeiter das ist, legt die Karte am Mitarbeiter fest */
export const Route = createFileRoute("/_app/meine-unterlagen")({
  loader: () => getMeineUnterlagen(),
  head: () => ({ meta: [{ title: tabTitel("Meine Unterlagen") }], links: [{ rel: "stylesheet", href: reportStyles }] }),
  component: MeineUnterlagenPage,
});

function MeineUnterlagenPage() {
  const unterlagen = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Meine Unterlagen</h1>
          {unterlagen && <p className="muted">{unterlagen.name}</p>}
        </div>
      </div>
      {unterlagen ? <Unterlagen {...unterlagen} /> : <p className="muted">Für deinen Zugang sind keine Unterlagen freigegeben. Frag in der Firma nach.</p>}
    </>
  );
}

type Stand = NonNullable<Awaited<ReturnType<typeof getMeineUnterlagen>>>;

function Unterlagen({ abrechnungen, bescheinigungen, meldungen, bis }: Stand) {
  const jahre = [...new Set(abrechnungen.map(({ year }) => year))];
  return (
    <div className="stack">
      {bis && <div className="banner banner-info">Du siehst sie bis zum {formatDate(bis)}. Lade herunter, was du behalten willst.</div>}
      {bescheinigungen.length > 0 && (
        <section className="card stack" aria-labelledby="bescheinigungen-heading">
          <h2 id="bescheinigungen-heading">Lohnsteuerbescheinigungen</h2>
          <ul className="mail-dateien">
            {bescheinigungen.map((jahr) => (
              <li key={jahr}>
                <span>{jahr}</span>
                <a href={`/api/meine-unterlagen/bescheinigung/${jahr}`} aria-label={`Lohnsteuerbescheinigung ${jahr} herunterladen`}>
                  Herunterladen
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {meldungen.length > 0 && (
        <section className="card stack" aria-labelledby="meldungen-heading">
          <h2 id="meldungen-heading">Meldungen zur Sozialversicherung</h2>
          <ul className="mail-dateien">
            {meldungen.map(({ id, titel, datum }) => (
              <li key={id}>
                <span>
                  {titel} <span className="small muted">· gemeldet am {formatDate(datum)}</span>
                </span>
                <a href={`/api/meine-unterlagen/meldung/${id}`} aria-label={`${titel} herunterladen`}>
                  Herunterladen
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {jahre.map((jahr) => (
        <section key={jahr} className="card stack" aria-labelledby={`abrechnungen-${jahr}`}>
          <h2 id={`abrechnungen-${jahr}`}>Abrechnungen {jahr}</h2>
          <ScrollTable className="report-table stack-table">
            <thead>
              <tr>
                <th>Monat</th>
                <th>Zahltag</th>
                <th className="num">Auszahlung</th>
                <th>PDF</th>
              </tr>
            </thead>
            <tbody>
              {abrechnungen
                .filter(({ year }) => year === jahr)
                .map(({ id, year, month, zahltag, auszahlung, storniert }) => {
                  const ersetzt = storniert && abrechnungen.some((a) => a.year === year && a.month === month && !a.storniert);
                  const monat = formatMonthLabel(formatMonthValue(year, month));
                  return (
                    <tr key={id}>
                      <td>
                        {monat}
                        {storniert && <span className="small muted"> · storniert{ersetzt && ", es gilt die neue Abrechnung"}</span>}
                      </td>
                      <td data-label="Zahltag">{formatDate(zahltag)}</td>
                      <td className="num" data-label="Auszahlung">
                        {formatEuro(auszahlung)}
                      </td>
                      <td data-label="PDF">
                        <a href={`/api/meine-unterlagen/abrechnung/${id}?download`} aria-label={`Abrechnung ${monat} herunterladen`}>
                          Herunterladen
                        </a>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </ScrollTable>
        </section>
      ))}
      {jahre.length === 0 && bescheinigungen.length === 0 && meldungen.length === 0 && (
        <p className="muted">Noch keine Abrechnung. Sobald eine fertig ist, steht sie hier.</p>
      )}
    </div>
  );
}
