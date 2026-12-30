import { createFileRoute, Link } from "@tanstack/react-router";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../components/ListenFilter.tsx";
import { Field } from "../../components/Field.tsx";
import {
  KONTENPLAN_ARTEN,
  KONTENPLAN_FILTER,
  type KontenplanArt,
  kontenplanExportAdresse,
  kontenplanSuche,
  kontenplanTreffer,
} from "../../lib/kontenplan-auswahl.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { RechtLink, useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { getKontenplan } from "../../server/functions/kontenplan.ts";
import styles from "../../styles/auswertungen.css?url";
import eigene from "../../styles/kontenplan.css?url";

/* Alle Konten des Kontenrahmens mit Zweck, Umsatzsteuer und Zeile der Gewinnermittlung; Auswahl in der Adresse, auch für den Export */

export const Route = createFileRoute("/_app/kontenplan")({
  validateSearch: kontenplanSuche,
  loader: () => getKontenplan(),
  head: () => ({
    meta: [{ title: tabTitel("Kontenplan") }],
    links: [styles, eigene].map((href) => ({ rel: "stylesheet", href })),
  }),
  component: KontenplanPage,
});

type Zeile = Awaited<ReturnType<typeof getKontenplan>>["zeilen"][number];

const FILTER_NAME = { bebucht: "Bebucht", eigene: "Eigene" } as const;

function KontenplanPage() {
  const { kontenrahmen, zeileTitel, zeilen } = Route.useLoaderData();
  const { user } = Route.useRouteContext();
  const eigeneKonten = useRecht("einstellungen");
  const suche = Route.useSearch();
  const navigate = Route.useNavigate();
  const [text, setText] = useTextInAdresse(
    suche.suche,
    (wert) => void navigate({ search: (prev) => ({ ...prev, suche: wert }), replace: true, resetScroll: false }),
    "suche",
    100,
  );
  const auswahl = { ...suche, suche: text || undefined };
  const gezeigt = kontenplanTreffer(zeilen, auswahl);
  const klassen = [...new Set(gezeigt.map((z) => `${z.account.charAt(0)} · ${z.klasse}`))];
  const hatEigene = zeilen.some((z) => z.eigen);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/konten", user.role === "inhaber")}</div>
          <h1>Kontenplan {kontenrahmen}</h1>
        </div>
        <div className="actions">
          {(["csv", "pdf"] as const).map((format) => (
            <a key={format} className="btn" href={kontenplanExportAdresse(format, auswahl)} download>
              {format.toUpperCase()}
            </a>
          ))}
          <RechtLink to="/kontenplan/wechsel" className="btn">
            Zu {kontenrahmen === "SKR03" ? "SKR04" : "SKR03"} wechseln
          </RechtLink>
          <Link to="/konten" className="btn">
            Salden
          </Link>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Die Konten, auf die hier gebucht wird, und wofür sie da sind.
        {eigeneKonten && (
          <>
            {" "}
            Eigene Konten legst du unter{" "}
            <Link to="/einstellungen" search={{ bereich: "konten" }}>
              Einstellungen › Eigene Konten
            </Link>{" "}
            an.
          </>
        )}
      </p>
      <FilterLeiste label="Kontenplan filtern" zaehler={zaehlerText(gezeigt.length, zeilen.length, ["Konto", "Konten"])}>
        <FilterSuche label="Konto suchen" placeholder="Suchen: Nummer, Name, Zweck" value={text} onChange={setText} maxLength={100} />
        <nav aria-label="Auswahl" className="chip-row">
          {([undefined, ...KONTENPLAN_FILTER] as const)
            .filter((f) => f !== "eigene" || hatEigene || suche.nur === "eigene")
            .map((nur) => (
              <Link
                key={nur ?? "alle"}
                from="/kontenplan"
                to="/kontenplan"
                activeOptions={{ explicitUndefined: true }}
                search={(prev) => ({ ...prev, nur })}
                resetScroll={false}
                className={suche.nur === nur ? "chip active" : "chip"}
                aria-current={suche.nur === nur ? "page" : undefined}
              >
                {nur ? FILTER_NAME[nur] : "Alle"}
              </Link>
            ))}
        </nav>
        <Field label="Art" hideLabel>
          {(control) => (
            <select
              {...control}
              value={suche.art ?? ""}
              onChange={(e) =>
                void navigate({ search: (prev) => ({ ...prev, art: (e.target.value || undefined) as KontenplanArt | undefined }), resetScroll: false })
              }
            >
              <option value="">Alle Arten</option>
              {Object.entries(KONTENPLAN_ARTEN).map(([art, name]) => (
                <option key={art} value={art}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </FilterLeiste>
      <section className="card" aria-label="Kontenplan">
        {gezeigt.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Kein Konto passt zum Filter.{" "}
            <Link to="/kontenplan" search={{}} onClick={() => setText("")}>
              Filter zurücksetzen
            </Link>
          </p>
        ) : (
          <table className="report-table sticky-head stack-table kontenplan">
            <thead>
              <tr>
                <th scope="col">Konto</th>
                <th scope="col">Bezeichnung und Zweck</th>
                <th scope="col">Art</th>
                <th scope="col">Umsatzsteuer</th>
                <th scope="col">Kategorie</th>
                <th scope="col">{zeileTitel}</th>
              </tr>
            </thead>
            {klassen.map((klasse) => (
              <tbody key={klasse}>
                <tr className="group-row">
                  <th colSpan={6} scope="colgroup">
                    Klasse {klasse}
                  </th>
                </tr>
                {gezeigt
                  .filter((z) => `${z.account.charAt(0)} · ${z.klasse}` === klasse)
                  .map((z) => (
                    <Kontozeile key={z.account} z={z} zeileTitel={zeileTitel} />
                  ))}
              </tbody>
            ))}
          </table>
        )}
      </section>
    </>
  );
}

function Kontozeile({ z, zeileTitel }: { z: Zeile; zeileTitel: string }) {
  return (
    <tr>
      <td className="mono" data-label="Konto">
        {z.bebucht ? (
          <Link to="/konten/$konto" params={{ konto: z.account }} title="Kontenblatt öffnen">
            {z.account}
          </Link>
        ) : (
          z.account
        )}
      </td>
      <td data-label="Bezeichnung">
        <div>
          {z.name || <span className="muted">ohne Bezeichnung</span>}
          {z.eigen && <span className="small muted"> · {z.archiviert ? "eigenes Konto, stillgelegt" : "eigenes Konto"}</span>}
        </div>
        <div className="small muted">{z.wofuer}</div>
      </td>
      <td data-label="Art">{KONTENPLAN_ARTEN[z.art]}</td>
      <td data-label="Umsatzsteuer">{z.steuer ?? ""}</td>
      <td data-label="Kategorie">{z.kategorie ?? ""}</td>
      <td data-label={zeileTitel}>{z.zeile ?? ""}</td>
    </tr>
  );
}
