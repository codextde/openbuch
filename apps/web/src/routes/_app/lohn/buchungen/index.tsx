import { formatEuro } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { monatTitel, ZU_ZAHLEN_AN, ZU_ZAHLEN_ARTEN, ZU_ZAHLEN_NAME } from "../../../../components/lohnbuero/posten.ts";
import { Status } from "../../../../components/Status.tsx";
import { formatDate } from "../../../../lib/format.ts";
import { tabTitel } from "../../../../lib/tab-titel.ts";
import { getLohnbuchungen } from "../../../../server/functions/lohnbuero.ts";
import styles from "../../../../styles/auswertungen.css?url";

/** Personal › Lohn › Lohnbuchungen: Lohn, den ein Steuer- oder Lohnbüro abrechnet, und was davon noch zu zahlen ist */
export const Route = createFileRoute("/_app/lohn/buchungen/")({
  loader: () => getLohnbuchungen(),
  head: () => ({ meta: [{ title: tabTitel("Lohnbuchungen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: LohnbuchungenPage,
});

type Data = Awaited<ReturnType<typeof getLohnbuchungen>>;
type Buchung = Data["buchungen"][number];

const FORDERUNG_NAME: Record<keyof Data["forderungen"], [name: string, von: string]> = {
  vorschuss: ["Vorschüsse", "von Beschäftigten, mit dem nächsten Lohn verrechnen"],
  aagForderung: ["Erstattung U1 und U2", "von Krankenkassen"],
  kugForderung: ["Kurzarbeitergeld", "von der Agentur für Arbeit"],
};

/** Salden der Lohnkonten; nur was nicht ausgeglichen ist */
function Offen({ data }: { data: Data }) {
  const zeilen = [
    ...ZU_ZAHLEN_ARTEN.map((art) => ({ key: art, name: ZU_ZAHLEN_NAME[art], wem: ZU_ZAHLEN_AN[art], betrag: data.gesamt[art] })),
    ...(Object.keys(FORDERUNG_NAME) as (keyof typeof FORDERUNG_NAME)[]).map((art) => ({
      key: art,
      name: FORDERUNG_NAME[art][0],
      wem: FORDERUNG_NAME[art][1],
      betrag: data.forderungen[art],
    })),
  ].filter((z) => z.betrag !== 0);
  return (
    <section className="card stack" aria-labelledby="lohn-offen">
      <h2 id="lohn-offen" style={{ margin: 0 }}>
        Noch offen
      </h2>
      {zeilen.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Alles bezahlt.
        </p>
      ) : (
        <>
          <dl className="facts lohn-offen">
            {zeilen.map((z) => (
              <div key={z.key}>
                <dt>
                  {z.name} <span className="small muted">{z.betrag < 0 ? "mehr bezahlt als gebucht" : z.wem}</span>
                </dt>
                <dd className="amount">{formatEuro(Math.abs(z.betrag))}</dd>
              </div>
            ))}
          </dl>
          <p className="small muted" style={{ margin: 0 }}>
            Ordne die Zahlungen in der <Link to="/bank">Bank</Link> als Lohn, Lohnsteuer oder SV-Beiträge zu, dann verschwinden sie hier. Die Beträge enthalten
            auch eigene Lohnabrechnungen aus OpenBuch.
          </p>
        </>
      )}
    </section>
  );
}

function BuchungStatus({ b, today }: { b: Buchung; today: string }) {
  if (b.storniert) return <Status>Storniert</Status>;
  const offen = Object.values(b.offen).reduce((s, betrag) => s + betrag, 0);
  if (offen === 0) return <Status tone="ok">Bezahlt</Status>;
  return (
    <Status tone="warn" emphasis={b.offen.netto > 0 && b.zahltag < today ? "urgent" : "notice"} detail={formatEuro(offen)}>
      Offen
    </Status>
  );
}

function Liste({ data }: { data: Data }) {
  return (
    <section className="card stack" aria-labelledby="lohn-liste">
      <h2 id="lohn-liste" style={{ margin: 0 }}>
        Buchungen
      </h2>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Monat</th>
            <th scope="col">Zahltag</th>
            <th scope="col" className="num">
              Kosten
            </th>
            {(["netto", "lohnsteuer", "sozialversicherung"] as const).map((art) => (
              <th key={art} scope="col" className="num">
                {ZU_ZAHLEN_NAME[art]}
              </th>
            ))}
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {data.buchungen.map((b) => (
            <tr key={b.id}>
              <th scope="row" data-label="Monat">
                <Link to="/lohn/buchungen/$id" params={{ id: b.id }}>
                  {monatTitel(b.monat)}
                  {b.bezeichnung && ` · ${b.bezeichnung}`}
                </Link>
              </th>
              <td data-label="Zahltag">{formatDate(b.zahltag)}</td>
              <td className="num" data-label="Kosten">
                {formatEuro(b.aufwand)}
              </td>
              {(["netto", "lohnsteuer", "sozialversicherung"] as const).map((art) => (
                <td key={art} className="num" data-label={ZU_ZAHLEN_NAME[art]}>
                  {formatEuro(b.zuZahlen[art])}
                </td>
              ))}
              <td data-label="Status">
                <BuchungStatus b={b} today={data.today} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const Neu = ({ className = "btn btn-primary" }: { className?: string }) => (
  <Link to="/lohn/buchungen/neu" className={className}>
    Lohn buchen
  </Link>
);

function LohnbuchungenPage() {
  const data = Route.useLoaderData();
  const leer = data.buchungen.length === 0;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link>
          </div>
          <h1>Lohnbuchungen</h1>
        </div>
        <div className="actions">
          <Neu />
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Für Lohn, den dein Steuer- oder Lohnbüro abrechnet: Du buchst einmal im Monat die Summen aus seinem Buchungsbeleg. Die Kosten stehen dann im richtigen
        Monat, und OpenBuch weiß, was noch zu zahlen ist.
      </p>
      {leer ? (
        <section className="card stack" aria-label="Lohnbuchungen">
          <p className="muted" style={{ margin: 0 }}>
            Noch keine Lohnbuchung. Du brauchst dafür den Buchungsbeleg oder das Lohnjournal des Monats, oder du liest den DATEV-Buchungsstapel deines Lohnbüros
            ein.
          </p>
          <div className="actions">
            <Neu className="btn" />
          </div>
        </section>
      ) : (
        <div className="stack" style={{ gap: 24 }}>
          <Offen data={data} />
          <Liste data={data} />
        </div>
      )}
    </>
  );
}
