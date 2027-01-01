import { tabTitel } from "../../lib/tab-titel.ts";
import { kalenderjahr } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useState, type MouseEvent } from "react";
import { DatevExportStand } from "../../components/DatevExportStand.tsx";
import { Icon } from "../../components/Icon.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { TwoFactorCard } from "../../components/TwoFactorCard.tsx";
import { PasskeysCard } from "../../components/PasskeysCard.tsx";
import { EXPORT_HEADER, downloadFrom } from "../../lib/download.ts";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { EmpfehlungCard } from "../../openbuch/austausch/EmpfehlungCard.tsx";
import { OffeneFragen } from "../../openbuch/austausch/OffeneFragen.tsx";
import { hatEinzelrechte } from "../../openbuch/rechte/navigation.ts";
import { MeinZugangKarte } from "../../openbuch/zugang/MeinZugangKarte.tsx";
import { getAustauschStand, getKanzlei } from "../../server/functions/austausch.ts";
import { getSteuerberatungStart } from "../../server/functions/zugang.ts";
import { Field } from "../../components/Field.tsx";
import { jahrText } from "../../lib/jahre.ts";

/** Startseite der Steuerberatung: was sich seit dem letzten Besuch geändert hat, Exporte, eigener Zugang */
export const Route = createFileRoute("/_app/steuerberatung")({
  loader: async () => {
    const [start, austausch, kanzlei] = await Promise.all([getSteuerberatungStart(), getAustauschStand(), getKanzlei()]);
    return { ...start, austausch, kanzlei };
  },
  head: () => ({ meta: [{ title: tabTitel("Steuerberatung") }] }),
  component: SteuerberatungPage,
});

type Data = Awaited<ReturnType<typeof getSteuerberatungStart>>;

function SteuerberatungPage() {
  const { aenderungen, years, austausch, kanzlei } = Route.useLoaderData();
  const { user, oidc } = Route.useRouteContext();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Zugang für die Steuerberatung{hatEinzelrechte(user) ? "" : " · nur lesen"}</div>
          <h1>Steuerberatung</h1>
        </div>
      </div>
      {user.role === "inhaber" && (
        <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
          So sieht deine Steuerberatung Haben. Zugänge verwaltest du unter{" "}
          <Link to="/einstellungen" search={{ bereich: oidc.only ? "zugaenge" : "sicherheit" }}>
            Einstellungen › {oidc.only ? "Zugänge" : "Sicherheit"}
          </Link>
          .
        </p>
      )}
      <OffeneFragen stand={austausch} />
      <Aenderungen data={aenderungen} />
      <Exporte years={years} />
      <EmpfehlungCard kanzlei={kanzlei} />
      {!oidc.only && (
        <>
          <MeinZugangKarte />
          <PasskeysCard />
          <TwoFactorCard />
        </>
      )}
    </>
  );
}

/** Wie der Beleg-Alert in Lexware Office: was seit dem vorigen Besuch dazugekommen ist */
function Aenderungen({ data }: { data: Data["aenderungen"] }) {
  if (!data.since) {
    return (
      <section className="card" aria-labelledby="aenderungen-heading">
        <h2 id="aenderungen-heading">Seit deinem letzten Besuch</h2>
        <p className="small muted" style={{ margin: 0 }}>
          Erster Besuch. Ab der nächsten Anmeldung steht hier, was sich seitdem geändert hat.
        </p>
      </section>
    );
  }
  const rows = [
    { n: data.neueBelege, text: data.neueBelege === 1 ? "neuer Beleg" : "neue Belege", to: "/belege" as const, search: { status: "pruefen" as const } },
    {
      n: data.gebuchteBelege,
      text: data.gebuchteBelege === 1 ? "Beleg gebucht" : "Belege gebucht",
      to: "/belege" as const,
      search: { status: "gebucht" as const },
    },
    { n: data.rechnungen, text: data.rechnungen === 1 ? "Rechnung festgeschrieben" : "Rechnungen festgeschrieben", to: "/rechnungen" as const },
    { n: data.buchungen, text: data.buchungen === 1 ? "Buchung im Journal" : "Buchungen im Journal", to: "/buchungen" as const },
  ];
  const nothing = rows.every((row) => row.n === 0);
  return (
    <section className="card" aria-labelledby="aenderungen-heading">
      <h2 id="aenderungen-heading">Seit deinem letzten Besuch</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Letzter Besuch {formatDateTime(data.since)}.
      </p>
      {data.rueckwirkend > 0 && (
        <div className="banner" role="status">
          <Icon name="alert" />
          <span>
            {data.rueckwirkend === 1 ? "Eine Buchung trägt" : `${data.rueckwirkend} Buchungen tragen`} ein Datum vor deinem letzten Besuch und ändern damit
            einen Zeitraum, den du vielleicht schon angesehen hast.
          </span>
        </div>
      )}
      {nothing ? (
        <p className="small muted" style={{ margin: 0 }}>
          Seitdem hat sich nichts geändert.
        </p>
      ) : (
        <ul className="stack" style={{ gap: 12, margin: 0, paddingLeft: 20 }}>
          {rows
            .filter((row) => row.n > 0)
            .map((row) => (
              <li key={row.text}>
                {row.to === "/belege" ? (
                  <Link to="/belege" search={row.search}>
                    {row.n} {row.text}
                  </Link>
                ) : (
                  <Link to={row.to}>
                    {row.n} {row.text}
                  </Link>
                )}
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}

function Exporte({ years }: { years: number[] }) {
  const { wirtschaftsjahrBeginn, wirtschaftsjahr, berichtsTag } = Route.useRouteContext();
  const [year, setYear] = useState(() => kalenderjahr(berichtsTag));
  const [exporte, setExporte] = useState(0);
  const { notice, setNotice, run } = useAction();
  // Über fetch, damit eine Ablehnung (etwa neue Personenkonten, die nur der Inhaber festschreibt) hier lesbar erscheint (#452),
  // ebenso Nummern, die im Belegfeld 1 zusammenfallen (#675). Öffnet der Inhaber die Seite, zählt sein Download als Export (#4056)
  function onDatev(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    void run(async () => {
      const hinweis = await downloadFrom(`/api/datev/${year}`, `EXTF_Buchungsstapel_${year}.csv`, { [EXPORT_HEADER]: "1" });
      setExporte((n) => n + 1);
      if (hinweis) setNotice({ tone: "info", text: hinweis });
    });
  }
  return (
    <section className="card" aria-labelledby="exporte-heading">
      <h2 id="exporte-heading">Exporte</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Das Jahresarchiv enthält alle Rechnungen, Belege, Buchungen, Bankumsätze und Voranmeldungen eines Jahres mit den Originaldateien, CSV-Tabellen und
        Prüfsummen. Der DATEV-Buchungsstapel braucht Berater- und Mandantennummer, die der Inhaber in den Einstellungen hinterlegt.
        {/* Ein Jahr für alle drei Knöpfe: das Archiv nach § 147 AO im Kalenderjahr, die Bücher im Wirtschaftsjahr (#2881) */}
        {wirtschaftsjahrBeginn !== 1 &&
          ` Das Jahresarchiv umfasst das Kalenderjahr ${year}, Buchungsstapel und Saldenliste das Wirtschaftsjahr ${jahrText(year, wirtschaftsjahr)}.`}
      </p>
      <Field label="Jahr" style={{ maxWidth: 200 }}>
        {(control) => (
          <select {...control} value={year} onChange={(event) => setYear(Number(event.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="actions">
        <a className="btn" href={`/api/export/${year}`} download>
          Jahresarchiv (ZIP)
        </a>
        <a className="btn" href={`/api/datev/${year}`} download onClick={onDatev}>
          DATEV-Buchungsstapel
        </a>
        <a className="btn" href={`/api/konten/${year}`} download>
          Saldenliste (CSV)
        </a>
      </div>
      <p className="small" style={{ margin: 0 }}>
        Für einen Monat, ein Quartal oder freie Tage, dazu Bankumsätze, Listen und Kontenblätter: <Link to="/exporte">Exporte für einen Zeitraum</Link>
      </p>
      <NoticeBanner notice={notice} />
      <DatevExportStand year={year} period="jahr" exporte={exporte} />
    </section>
  );
}
