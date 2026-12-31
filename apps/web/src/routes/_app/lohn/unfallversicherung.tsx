import { currentYear, datumText, formatEuro, kalenderjahr } from "@haben/core";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { z } from "zod/mini";
import { Icon } from "../../../components/Icon.tsx";
import { KartenKopf } from "../../../components/lohn/KartenKopf.tsx";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { Status } from "../../../components/Status.tsx";
import { Formular } from "../../../components/sv-meldeportal/Formular.tsx";
import { Vermerk } from "../../../components/sv-meldeportal/Vermerk.tsx";
import { Personen } from "../../../components/unfallversicherung/Personen.tsx";
import { Tarifstellen, type UvSeite } from "../../../components/unfallversicherung/Tarifstellen.tsx";
import { JahrAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { IM_KALENDERJAHR, jahrSchritt, naheJahre } from "../../../lib/jahre.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getUnfallversicherung } from "../../../server/functions/lohn-unfallversicherung.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Unfallversicherung: Gefahrtarifstellen, Aufteilung der Personen und der Lohnnachweis zum Abtippen (docs/lohn-unfallversicherung.md) */

export const Route = createFileRoute("/_app/lohn/unfallversicherung")({
  validateSearch: z.object({ jahr: z.optional(z.int().check(z.minimum(2000), z.maximum(2100))) }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr ?? currentYear() }),
  loader: ({ deps }) => getUnfallversicherung({ data: deps.jahr }),
  head: () => ({ meta: [{ title: tabTitel("Unfallversicherung") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: UnfallversicherungPage,
});

function Traeger({ data }: { data: UvSeite }) {
  const t = data.traeger;
  return (
    <section className="card stack" aria-labelledby="traeger-heading">
      <KartenKopf id="traeger-heading" titel="Berufsgenossenschaft">
        <Link to="/einstellungen" search={{ bereich: "lohn" }} className="btn btn-sm">
          Ändern
        </Link>
      </KartenKopf>
      {t.betriebsnummer ? (
        <dl className="facts">
          <dt>Träger</dt>
          <dd>{t.name || `Betriebsnummer ${t.betriebsnummer}`}</dd>
          <dt>Unternehmensnummer</dt>
          <dd className="mono">{t.unternehmensnummer || "fehlt"}</dd>
          <dt>Entgelt zählt bis</dt>
          <dd>{t.hoechstbetrag === null ? "nicht hinterlegt" : `${formatEuro(t.hoechstbetrag)} je Person im Jahr ${data.jahr}`}</dd>
        </dl>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Noch nicht eingetragen. Betriebsnummer und Unternehmensnummer stehen im Bescheid deiner Berufsgenossenschaft.
        </p>
      )}
    </section>
  );
}

function Nachweis({ data, n }: { data: UvSeite; n: UvSeite["nachweise"][number] | undefined }) {
  const id = `nachweis-${n?.gegenstand ?? "heading"}`;
  if (data.traeger.ohneLohnnachweis) {
    return (
      <section className="card stack" aria-labelledby="nachweis-heading">
        <h2 id="nachweis-heading" style={{ margin: 0 }}>
          Lohnnachweis {data.jahr}
        </h2>
        <p style={{ margin: 0 }}>
          {data.traeger.name} nimmt nicht am elektronischen Lohnnachweis teil. Melde die Löhne so, wie der Träger es verlangt; Entgelt und Stunden stehen oben
          bei den Personen.
        </p>
      </section>
    );
  }
  return (
    <section className="card stack" aria-labelledby={id}>
      <KartenKopf id={id} titel={data.nachweise.length > 1 && n ? n.titel : `Lohnnachweis ${data.jahr}`}>
        {n && (
          <Status
            tone={n.stand.geaendert ? "danger" : n.stand.abgegeben ? "ok" : "warn"}
            emphasis={n.stand.abgegeben && !n.stand.geaendert ? undefined : "notice"}
          >
            {n.stand.geaendert ? "Geändert seit Abgabe" : n.stand.abgegeben ? "Abgegeben" : n.stand.verzicht ? "Nicht nötig" : "Offen"}
          </Status>
        )}
      </KartenKopf>
      {n ? (
        <>
          <p className="small muted" style={{ margin: 0 }}>
            Im SV-Meldeportal: {n.formular}. Frist: {datumText(n.frist!)}. OpenBuch rechnet die Werte und sendet nichts; die Übermittlung ist geprüften
            Lohnprogrammen und dem Portal vorbehalten (§ 99 SGB IV).
          </p>
          {n.hinweise.length > 0 && (
            <div className="banner banner-info" role="note">
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {n.hinweise.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          )}
          <Formular abschnitte={n.abschnitte} titel="h3" />
          <div className="actions">
            <NewTabLink className="btn btn-sm" href={`/api/lohn/unfallversicherung/${data.jahr}/pdf`}>
              PDF mit Werten je Person
            </NewTabLink>
            <a className="btn btn-sm" href={`/api/lohn/unfallversicherung/${data.jahr}/csv`}>
              <Icon name="download" /> CSV
            </a>
          </div>
          <Vermerk gegenstand={n.gegenstand} titel={n.titel} stand={n.stand} heute={data.heute} />
        </>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Er entsteht aus den festgeschriebenen Abrechnungen. Für {data.jahr} gibt es noch keine.
        </p>
      )}
    </section>
  );
}

function UnfallversicherungPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const zurueck = jahrSchritt(data.jahr, -1, IM_KALENDERJAHR);
  const vor = jahrSchritt(data.jahr, 1, IM_KALENDERJAHR);
  return (
    <>
      <div className="page-head">
        <div>
          <p className="small" style={{ margin: 0 }}>
            <Link to="/lohn">Lohn</Link>
          </p>
          <h1>Unfallversicherung</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl
            label="Jahr wählen"
            fokus="uv-jahr"
            zurueck={zurueck ? { label: zurueck.label, link: { to: "/lohn/unfallversicherung", search: { jahr: zurueck.jahr } } } : null}
            vor={vor ? { label: vor.label, link: { to: "/lohn/unfallversicherung", search: { jahr: vor.jahr } } } : null}
          >
            <JahrAuswahl
              jahr={data.jahr}
              jahre={naheJahre(data.jahr, kalenderjahr(data.heute))}
              onWahl={(jahr) => void navigate({ to: "/lohn/unfallversicherung", search: { jahr } })}
            />
          </Zeitraumwahl>
        </div>
      </div>
      <div className="stack">
        <Traeger data={data} />
        <Tarifstellen data={data} />
        <Personen data={data} />
        {(data.nachweise.length > 0 ? data.nachweise : [undefined]).map((n) => (
          <Nachweis key={n?.gegenstand ?? ""} data={data} n={n} />
        ))}
      </div>
    </>
  );
}
