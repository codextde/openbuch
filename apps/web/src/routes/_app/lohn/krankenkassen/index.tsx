import { currentMonth, currentYear, u1Satz } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NewTabLink } from "../../../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../../../components/Optionsfelder.tsx";
import { prozent } from "../../../../components/lohn/kassensatz.ts";
import { formatDate } from "../../../../lib/format.ts";
import { tabTitel } from "../../../../lib/tab-titel.ts";
import { useAction } from "../../../../lib/use-action.ts";
import { getKrankenkassen, saveU1TeilnahmeFn } from "../../../../server/functions/krankenkassen.ts";
import styles from "../../../../styles/auswertungen.css?url";

/* Personal › Lohn › Krankenkassen: Sätze und Zahlung je Kasse, Teilnahme am U1-Verfahren (docs/lohn-krankenkassen.md) */

/** Im Dezember geht es schon um das nächste Jahr */
const zieljahr = () => (currentMonth().month === 12 ? currentYear() + 1 : currentYear());

export const Route = createFileRoute("/_app/lohn/krankenkassen/")({
  loader: () => getKrankenkassen({ data: { jahr: zieljahr() } }),
  head: () => ({ meta: [{ title: tabTitel("Krankenkassen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KrankenkassenPage,
});

type Data = Awaited<ReturnType<typeof getKrankenkassen>>;

function U1Karte({ data }: { data: Data }) {
  const router = useRouter();
  const speichern = useServerFn(saveU1TeilnahmeFn);
  const { notice, run } = useAction();
  const { teilnahme, empfehlung, kleineMonate, jeMonat, ohneArbeitszeit } = data.u1;
  const hoechste = Math.max(...jeMonat);
  const vorjahr = data.jahr - 1;
  return (
    <section className="card stack" aria-labelledby="u1-heading">
      <h2 id="u1-heading" style={{ margin: 0 }}>
        Umlage U1 im Jahr {data.jahr}
      </h2>
      <Optionsfelder
        label="Nimmt dein Betrieb am U1-Verfahren teil?"
        options={[
          { value: "ja", label: "Ja, höchstens 30 Beschäftigte" },
          { value: "nein", label: "Nein, mehr als 30" },
        ]}
        value={teilnahme === null ? null : teilnahme ? "ja" : "nein"}
        onChange={(wert) =>
          void run(
            async () => {
              await speichern({ data: { jahr: data.jahr, teilnahme: wert === "ja" } });
              await router.invalidate();
            },
            wert === "ja" ? `Gespeichert: ${data.jahr} mit U1.` : `Gespeichert: ${data.jahr} ohne U1.`,
          )
        }
      />
      <p className="small muted" style={{ margin: 0 }}>
        {hoechste === 0
          ? `Für ${vorjahr} ist niemand angelegt. Bei einem neuen Betrieb zählt, wie viele du voraussichtlich beschäftigst. `
          : `${vorjahr} waren es an den Monatsersten höchstens ${prozent(hoechste)} Beschäftigte, in ${kleineMonate} Monaten höchstens 30. Danach: ${empfehlung ? "ja" : "nein"}. `}
        Teilzeit bis 10, 20 und 30 Stunden zählt 0,25, 0,5 und 0,75; Auszubildende zählen nicht (§ 1 AAG), schwerbehinderte Beschäftigte ziehst du selbst ab (§
        3 AAG).
        {ohneArbeitszeit > 0 && ` Bei ${ohneArbeitszeit} fehlt die Arbeitszeit, sie zählen voll.`}
      </p>
      <NoticeBanner notice={notice} />
    </section>
  );
}

function KassenTabelle({ data }: { data: Data }) {
  return (
    <table className="report-table stack-table">
      <thead>
        <tr>
          <th scope="col">Krankenkasse</th>
          <th scope="col">Betriebsnummer</th>
          <th scope="col" className="num">
            Zusatzbeitrag
          </th>
          <th scope="col" className="num">
            U1 (Erstattung)
          </th>
          <th scope="col" className="num">
            U2
          </th>
          <th scope="col">Zahlung</th>
          <th scope="col">Sätze seit</th>
        </tr>
      </thead>
      <tbody>
        {data.kassen.map((k) => {
          const u1 = k.satz && u1Satz(k.satz);
          const satz = (bp: number | null | undefined) => (k.minijob ? "wie Jahreswerte" : bp == null ? "–" : `${prozent(bp)} %`);
          return (
            <tr key={k.id}>
              <th scope="row" data-label="Krankenkasse">
                <Link to="/lohn/krankenkassen/$id" params={{ id: k.id }}>
                  {k.name}
                </Link>
                {k.personen > 0 && <span className="small muted"> · {k.personen === 1 ? "eine Person" : `${k.personen} Personen`}</span>}
              </th>
              <td data-label="Betriebsnummer" className="mono">
                {k.betriebsnummer}
              </td>
              <td className="num" data-label="Zusatzbeitrag">
                {k.minijob ? "–" : satz(k.satz?.zusatzbeitrag)}
              </td>
              <td className="num" data-label="U1 (Erstattung)">
                {u1 != null ? `${prozent(u1)} % (${prozent(k.satz!.u1Erstattung!)} %)` : satz(null)}
              </td>
              <td className="num" data-label="U2">
                {satz(k.satz?.u2)}
              </td>
              <td data-label="Zahlung">{k.zahlungsart === "lastschrift" ? "Lastschrift" : k.iban ? "Überweisung" : "Überweisung, IBAN fehlt"}</td>
              <td data-label="Sätze seit">{k.satz ? formatDate(k.satz.gueltigAb) : "–"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function KrankenkassenPage() {
  const data = Route.useLoaderData();
  const ohneNeueSaetze = data.kassen.filter((k) => !k.minijob && !k.fuerDasJahr && k.personen > 0);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link>
          </div>
          <h1>Krankenkassen</h1>
        </div>
        <div className="actions">
          <Link to="/lohn/krankenkassen/$id" params={{ id: "neu" }} className="btn btn-primary">
            Krankenkasse anlegen
          </Link>
        </div>
      </div>
      <div className="stack" style={{ gap: 24 }}>
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Zusatzbeitrag und Umlagen trägst du je Kasse einmal ein, mit dem Monat, ab dem sie gelten. Sie zählen dann für alle, die dort versichert sind. Die
          Sätze nennt die Kasse auf ihrer Seite für Arbeitgeber, die Zusatzbeiträge auch die{" "}
          <NewTabLink href="https://www.gkv-spitzenverband.de/service/krankenkassenliste/krankenkassen.jsp">Liste des GKV-Spitzenverbands</NewTabLink>.
        </p>
        {ohneNeueSaetze.length > 0 && (
          <div className="banner" role="note">
            Für {data.jahr} noch keine Sätze eingetragen: {ohneNeueSaetze.map((k) => k.name).join(", ")}. Viele Kassen ändern sie zum 1. Januar.
          </div>
        )}
        <section className="card stack" aria-labelledby="kassen-heading">
          <h2 id="kassen-heading" style={{ margin: 0 }}>
            Deine Krankenkassen
          </h2>
          {data.kassen.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              Noch keine. Eine neue Kasse entsteht auch von selbst, wenn du sie bei einem Mitarbeiter einträgst.
            </p>
          ) : (
            <KassenTabelle data={data} />
          )}
          {data.ohneEintrag.length > 0 && (
            <div className="banner banner-info" role="note">
              <span>
                Nur in den Lohndaten eines Mitarbeiters:{" "}
                {data.ohneEintrag.map((k, i) => (
                  <span key={k.betriebsnummer}>
                    {i > 0 && ", "}
                    <Link to="/lohn/krankenkassen/$id" params={{ id: "neu" }} search={{ aus: k.betriebsnummer }}>
                      {k.name || k.betriebsnummer} anlegen
                    </Link>
                  </span>
                ))}
                .
              </span>
            </div>
          )}
        </section>
        <U1Karte data={data} />
      </div>
    </>
  );
}
