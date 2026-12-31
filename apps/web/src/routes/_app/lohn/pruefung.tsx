import { currentYear, datumText, kalenderjahr, monatsname } from "@haben/core";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { z } from "zod/mini";
import { KartenKopf } from "../../../components/lohn/KartenKopf.tsx";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { JahrAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { downloadFrom } from "../../../lib/download.ts";
import { IM_KALENDERJAHR, jahrSchritt, naheJahre } from "../../../lib/jahre.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getLohnpruefung } from "../../../server/functions/lohn-pruefung.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Prüfungen: Dateien für die Lohnsteuer-Außenprüfung und die Betriebsprüfung der Rentenversicherung (docs/lohn-pruefung.md) */

export const Route = createFileRoute("/_app/lohn/pruefung")({
  validateSearch: z.object({ jahr: z.optional(z.int().check(z.minimum(2000), z.maximum(2100))) }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr ?? currentYear() }),
  loader: ({ deps }) => getLohnpruefung({ data: deps.jahr }),
  head: () => ({ meta: [{ title: tabTitel("Prüfungen beim Lohn") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: PruefungPage,
});

type Seite = ReturnType<typeof Route.useLoaderData>;

function Laden({ jahr, datei, name, children }: { jahr: number; datei: string; name: string; children: string }) {
  const { busy, notice, setNotice, run } = useAction();
  return (
    <>
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const hinweis = await downloadFrom(`/api/lohn/pruefung/${jahr}/${datei}`, name);
              setNotice(hinweis ? { tone: "info", text: hinweis } : { tone: "ok", text: "Die Datei ist geladen." });
            })
          }
        >
          {children}
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </>
  );
}

function Finanzamt({ data }: { data: Seite }) {
  return (
    <section className="card stack" aria-labelledby="finanzamt-heading">
      <KartenKopf id="finanzamt-heading" titel="Lohnsteuer-Außenprüfung" />
      <p style={{ margin: 0 }}>
        {data.finanzamt || "Dein Finanzamt"} prüft die Lohnkonten mit eigener Software und verlangt sie im Format der Digitalen LohnSchnittstelle (§ 41 Abs. 1
        EStG). Lade für jedes geprüfte Jahr eine Datei und gib sie dem Prüfer.
      </p>
      {data.dls ? (
        <Laden jahr={data.jahr} datei="finanzamt" name={`DLS-Lohn-${data.jahr}.zip`}>
          {`Datei für ${data.jahr} laden`}
        </Laden>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Für {data.jahr} gibt es keine festgeschriebenen Abrechnungen.
        </p>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Korrigierte Monate stehen mit dem Unterschied darin, nicht überschrieben. Fahrtenbücher von Firmenwagen lädst du beim Fahrzeug.
      </p>
    </section>
  );
}

function Rentenversicherung({ data }: { data: Seite }) {
  const { letztePruefung: p } = data;
  return (
    <section className="card stack" aria-labelledby="rv-heading">
      <KartenKopf id="rv-heading" titel="Betriebsprüfung der Rentenversicherung">
        <Link to="/einstellungen" search={{ bereich: "lohn" }} className="btn btn-sm">
          Letzte Prüfung eintragen
        </Link>
      </KartenKopf>
      <p style={{ margin: 0 }}>
        Die Rentenversicherung prüft mindestens alle vier Jahre (§ 28p SGB IV).{" "}
        {p
          ? `Zuletzt geprüft bis ${monatsname(kalenderjahr(p.bis), Number(p.bis.slice(5)))}, beendet am ${datumText(p.am)}.`
          : "Eine frühere Prüfung ist nicht eingetragen."}
      </p>
      <div className="banner banner-info" role="note">
        Senden darf die Daten nur ein systemgeprüftes Lohnprogramm (euBP, § 28p Abs. 6a SGB IV). OpenBuch ist keines. Gib die Dateien einem Lohnbüro, das sie
        übernimmt und sendet, oder zeig sie dem Prüfdienst.
      </div>
      {data.abrechnungen > 0 ? (
        <>
          <Laden jahr={data.jahr} datei="rentenversicherung" name={`Betriebspruefung-${data.jahr}.zip`}>
            {`Unterlagen für ${data.jahr} laden`}
          </Laden>
          <p className="small muted" style={{ margin: 0 }}>
            Beitragsabrechnung nach § 9 BVV, Stammdaten, Abrechnungen, Lohnarten, Fehlzeiten, Unfallversicherung und Lohnkonten als Tabellen.
          </p>
          <div className="actions">
            <NewTabLink className="btn btn-sm" href={`/api/lohn/pruefung/${data.jahr}/beitragsabrechnung`}>
              Beitragsabrechnung ansehen
            </NewTabLink>
            <Link to="/lohn/personalakte" className="btn btn-sm">
              Verträge und Nachweise
            </Link>
          </div>
        </>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Für {data.jahr} gibt es keine festgeschriebenen Abrechnungen.
        </p>
      )}
    </section>
  );
}

function PruefungPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const { personen, abrechnungen, berichtigt } = data;
  const zurueck = jahrSchritt(data.jahr, -1, IM_KALENDERJAHR);
  const vor = jahrSchritt(data.jahr, 1, IM_KALENDERJAHR);
  const wer = personen === 1 ? "eine Person" : `${personen} Personen`;
  const was = abrechnungen === 1 ? "eine Abrechnung" : `${abrechnungen} Abrechnungen`;
  return (
    <>
      <div className="page-head">
        <div>
          <p className="small" style={{ margin: 0 }}>
            <Link to="/lohn">Lohn</Link>
          </p>
          <h1>Prüfungen</h1>
          <p className="muted" style={{ margin: 0 }}>
            {abrechnungen === 0
              ? `${data.jahr} ist noch nichts abgerechnet.`
              : `${data.jahr}: ${wer}, ${was}${berichtigt > 0 ? `, davon ${berichtigt} storniert` : ""}.`}
          </p>
        </div>
        <div className="actions">
          <Zeitraumwahl
            label="Jahr wählen"
            fokus="pruefung-jahr"
            zurueck={zurueck ? { label: zurueck.label, link: { to: "/lohn/pruefung", search: { jahr: zurueck.jahr } } } : null}
            vor={vor ? { label: vor.label, link: { to: "/lohn/pruefung", search: { jahr: vor.jahr } } } : null}
          >
            <JahrAuswahl
              jahr={data.jahr}
              jahre={[...new Set([...naheJahre(data.jahr, currentYear()), ...data.jahre])].sort((a, b) => b - a)}
              onWahl={(jahr) => void navigate({ to: "/lohn/pruefung", search: { jahr } })}
            />
          </Zeitraumwahl>
        </div>
      </div>
      <div className="stack">
        {data.hinweise.length > 0 && (
          <div className="banner banner-warn" role="note">
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {data.hinweise.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </div>
        )}
        <Finanzamt data={data} />
        <Rentenversicherung data={data} />
      </div>
    </>
  );
}
