import { formatEuro, REISENDE } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { ReiseStatus, reisezeit } from "../../../openbuch/reisen/ReiseStatus.tsx";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { getReisen } from "../../../server/functions/reisen.ts";
import tabellen from "../../../styles/auswertungen.css?url";
import styles from "../../../styles/reisekosten.css?url";

/** Ausgaben › Reisekosten: Reisen von dir und den Beschäftigten, als Entwurf, gebucht oder noch auszuzahlen */
export const Route = createFileRoute("/_app/reisekosten/")({
  loader: () => getReisen(),
  head: () => ({ meta: [{ title: tabTitel("Reisekosten") }], links: [tabellen, styles].map((href) => ({ rel: "stylesheet", href })) }),
  component: ReisekostenPage,
});

type Zeile = Awaited<ReturnType<typeof getReisen>>["reisen"][number];

function Liste({ reisen }: { reisen: Zeile[] }) {
  return (
    <section className="card stack" aria-label="Reisen">
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Reise</th>
            <th scope="col">Zeit</th>
            <th scope="col">Gereist</th>
            <th scope="col" className="num">
              Betrag
            </th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {reisen.map((r) => (
            <tr key={r.id}>
              <th scope="row" data-label="Reise">
                <Link to="/reisekosten/$id" params={{ id: r.id }}>
                  {r.ziel || "Ohne Ziel"}
                </Link>
                <span className="small muted reise-zeile-info">{[r.nummer, r.anlass].filter(Boolean).join(" · ")}</span>
              </th>
              <td data-label="Zeit">{reisezeit(r)}</td>
              <td data-label="Gereist">
                {r.name}
                {r.reisender === "mitarbeiter" && <span className="small muted reise-zeile-info">{REISENDE.mitarbeiter}</span>}
              </td>
              <td className="num" data-label="Betrag">
                {formatEuro(r.betrag)}
              </td>
              <td data-label="Status">
                <ReiseStatus stand={r.stand} offen={r.offen} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const Neu = ({ className = "btn btn-primary" }: { className?: string }) => (
  <Link to="/reisekosten/neu" className={className}>
    Reise erfassen
  </Link>
);

function ReisekostenPage() {
  const { reisen } = Route.useLoaderData();
  const [buchhaltung, lohn] = [useRecht("buchhaltung"), useRecht("lohn")];
  const anlegen = buchhaltung || lohn;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/reisekosten")}</div>
          <h1>Reisekosten</h1>
        </div>
        {anlegen && (
          <div className="actions">
            <Neu />
          </div>
        )}
      </div>
      {reisen.length === 0 ? (
        <section className="card stack" aria-label="Reisen">
          <p className="muted" style={{ margin: 0 }}>
            Noch keine Reise. Trag ein, wer wann wohin gereist ist, dann rechnet OpenBuch Verpflegung und Kilometergeld aus, bucht sie und druckt die
            Abrechnung.
          </p>
          {anlegen && (
            <div className="actions">
              <Neu className="btn" />
            </div>
          )}
        </section>
      ) : (
        <Liste reisen={reisen} />
      )}
    </>
  );
}
