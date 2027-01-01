import { bwaZeitraumText, formatEuro, type WirtschaftsjahrEinstellung } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { FreierZeitraum } from "../../../components/FreierZeitraum.tsx";
import { zeitraeume } from "../../../components/Ledger.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { formatDate } from "../../../lib/format.ts";
import { artZuCode, codeZuArt, HOECHSTENS_JAHRE, laufendesJahr, naheJahre, zeitraumSchritt } from "../../../lib/jahre.ts";
import { KONTO_SEITEN, kontoDateiAdresse, type KontoSeite, kontoSuche, type KontoSuche, kontoWahl } from "../../../lib/konto-auswahl.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { holeKontaktkonto } from "../../../server/functions/kontaktkonto.ts";
import type { Bewegung } from "../../../server/modules/auswertungen/index.ts";
import tabellenStyles from "../../../styles/auswertungen.css?url";
import { berichtsZeit } from "../../../openbuch/auswertungen/berichtszeit.ts";
import styles from "../../../styles/openbuch-kontakte.css?url";

/*
 * Kundenkonto und Lieferantenkonto (docs/kontakte.md): Belege, Zahlungen, Skonto und Ausbuchungen eines Kontakts mit laufendem
 * Saldo, dazu der Auszug als Datei und die Saldenbestätigung. Zeitraum und Seite stehen in der Adresse.
 */
export const Route = createFileRoute("/_app/kontakte/$id_/konto")({
  validateSearch: kontoSuche,
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps, context }) =>
    holeKontaktkonto({
      data: { id: params.id, seite: deps.seite ?? null, zeitraum: kontoWahl(deps, context.wirtschaftsjahrBeginn, berichtsZeit(context)).zeitraum },
    }),
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(`${TITEL[loaderData?.seite ?? "kunde"]} ${loaderData?.kontakt.name ?? ""}`.trim()) }],
    links: [
      { rel: "stylesheet", href: tabellenStyles },
      { rel: "stylesheet", href: styles },
    ],
  }),
  component: KontoPage,
});

const TITEL: Record<KontoSeite, string> = { kunde: "Kundenkonto", lieferant: "Lieferantenkonto" };

type Neu = (s: Partial<KontoSuche>) => void;
type Wahl = ReturnType<typeof kontoWahl>;

function ZeitraumImKopf({
  id,
  wahl: { jahr, art, zeitraum },
  wj,
  suche,
  neu,
}: {
  id: string;
  wahl: Wahl;
  wj: WirtschaftsjahrEinstellung;
  suche: KontoSuche;
  neu: Neu;
}) {
  const frei = art === "frei";
  const ziel = (schritt: 1 | -1) => {
    const s = frei ? null : zeitraumSchritt({ jahr, code: artZuCode(art) }, schritt, wj);
    return (
      s && {
        label: s.label,
        link: { to: "/kontakte/$id/konto" as const, params: { id }, search: { ...suche, jahr: s.ziel.jahr, zeitraum: codeZuArt(s.ziel.code) } },
      }
    );
  };
  return (
    <Zeitraumwahl label="Zeitraum wählen" zurueck={ziel(-1)} vor={ziel(1)}>
      <ZeitraumAuswahl
        label="Zeitraum"
        wert={art}
        optionen={[...zeitraeume(jahr, wj.beginnMonat), { value: "frei", label: "Von–bis" }]}
        onWahl={(wert) => neu({ jahr, zeitraum: wert, von: wert === "frei" ? zeitraum.von : undefined, bis: wert === "frei" ? zeitraum.bis : undefined })}
      />
      <JahrAuswahl jahr={jahr} jahre={naheJahre(jahr, laufendesJahr(wj.beginnMonat))} wj={wj} disabled={frei} onWahl={(j) => neu({ jahr: j, zeitraum: art })} />
    </Zeitraumwahl>
  );
}

function KontoPage() {
  const { kontakt, seite, konto, zeitraum, archiv, empfaenger } = Route.useLoaderData();
  const { wirtschaftsjahr, wirtschaftsjahrBeginn, berichtsTag } = Route.useRouteContext();
  const suche = Route.useSearch();
  const navigate = Route.useNavigate();
  const wahl = kontoWahl(suche, wirtschaftsjahrBeginn, berichtsZeit({ berichtsTag }));
  const neu: Neu = (s) => void navigate({ search: (prev) => ({ ...prev, ...s }) });
  const datei = (format: Parameters<typeof kontoDateiAdresse>[1]) => kontoDateiAdresse(kontakt.id, format, seite, zeitraum);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/kontakte">Kontakte</Link> ›{" "}
            <Link to="/kontakte/$id" params={{ id: kontakt.id }}>
              {kontakt.name}
            </Link>
          </div>
          <h1>{TITEL[seite]}</h1>
        </div>
        <div className="actions">
          <ZeitraumImKopf id={kontakt.id} wahl={wahl} wj={wirtschaftsjahr} suche={suche} neu={neu} />
          <a className="btn" href={datei("csv")} download>
            CSV
          </a>
          <a className="btn" href={`${datei("pdf")}&download`}>
            PDF
          </a>
          {!kontakt.systemkontakt && !kontakt.isSammelkontakt && !empfaenger && (
            <a className="btn" href={`${datei("saldenbestaetigung")}&download`}>
              Saldenbestätigung
            </a>
          )}
        </div>
      </div>
      {wahl.art === "frei" && (
        <FreierZeitraum zeitraum={wahl.zeitraum} hoechstensJahre={HOECHSTENS_JAHRE} folgtAdresse onChange={(z) => neu({ zeitraum: "frei", ...z })} />
      )}
      {(kontakt.isCustomer && kontakt.isSupplier) || suche.seite ? <SeitenWahl id={kontakt.id} seite={seite} suche={suche} /> : null}
      <div className="kpi-grid konto-kacheln">
        <div className="card">
          <div className="kpi-label">Saldo zu Beginn</div>
          <div className="kpi-value">{formatEuro(konto.anfang)}</div>
          <div className="small muted">am {formatDate(zeitraum.von)}</div>
        </div>
        <div className="card kpi-wide">
          <div className="kpi-label">Bewegungen {bwaZeitraumText(zeitraum)}</div>
          <dl className="facts konto-summen">
            <dt>Soll</dt>
            <dd className="amount">{formatEuro(konto.soll)}</dd>
            <dt>Haben</dt>
            <dd className="amount">{formatEuro(konto.haben)}</dd>
          </dl>
        </div>
        <div className="card">
          <div className="kpi-label">Saldo am Ende</div>
          <div className="kpi-value">{formatEuro(konto.ende)}</div>
          <div className="small muted">{saldoWorte(konto.ende, kontakt.name)}</div>
        </div>
      </div>
      {empfaenger && empfaenger.length > 0 && <JeEmpfaenger {...{ empfaenger, seite, zeitraum }} id={kontakt.id} />}
      <Bewegungen {...{ zeitraum, konto }} />
      {archiv > 0 && (
        <p className="small muted">
          {archiv === 1 ? "Ein Beleg" : `${archiv} Belege`} aus dem Altprogramm {archiv === 1 ? "fehlt" : "fehlen"} hier: Ihre Zahlungen kamen beim Umzug nicht
          mit. Was damals offen war, steht im Konto.
        </p>
      )}
    </>
  );
}

const saldoWorte = (saldo: number, name: string) => (saldo > 0 ? `${name} schuldet dir` : saldo < 0 ? `Du schuldest ${name}` : "Ausgeglichen");

function SeitenWahl({ id, seite, suche }: { id: string; seite: KontoSeite; suche: KontoSuche }) {
  return (
    <nav aria-label="Konto" className="chip-row konto-seiten">
      {KONTO_SEITEN.map((s) => (
        <Link
          key={s}
          to="/kontakte/$id/konto"
          params={{ id }}
          search={{ ...suche, seite: s }}
          className={s === seite ? "chip active" : "chip"}
          aria-current={s === seite ? "page" : undefined}
        >
          {TITEL[s]}
        </Link>
      ))}
    </nav>
  );
}

function BelegLink({ ziel, children }: { ziel: Bewegung["ziel"]; children: string }) {
  return ziel.art === "rechnung" ? (
    <Link to="/rechnungen/$id" params={{ id: ziel.id }}>
      {children}
    </Link>
  ) : (
    <Link to="/belege/$id" params={{ id: ziel.id }}>
      {children}
    </Link>
  );
}

type Konto = Awaited<ReturnType<typeof holeKontaktkonto>>;

/** Hinter einem Sammelkontakt schuldet jeder nur seine Rechnungen: Die Saldenbestätigung geht deshalb an jeden einzeln */
function JeEmpfaenger({ id, empfaenger, seite, zeitraum }: Pick<Konto, "seite" | "zeitraum"> & { id: string; empfaenger: NonNullable<Konto["empfaenger"]> }) {
  const titel = useId();
  return (
    <section className="card" aria-labelledby={titel}>
      <h2 id={titel}>Offen je Empfänger</h2>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Empfänger</th>
            <th scope="col" className="num">
              Saldo
            </th>
            <th scope="col">Saldenbestätigung</th>
          </tr>
        </thead>
        <tbody>
          {empfaenger.map(({ rechnungId, name, saldo, problem }) => (
            <tr key={rechnungId}>
              <td data-label="Empfänger">{name ?? "Ohne Empfänger auf der Rechnung"}</td>
              <td className="num" data-label="Saldo">
                {formatEuro(saldo)}
              </td>
              <td data-label="Saldenbestätigung">
                {problem ? (
                  <span className="small muted">{problem}</span>
                ) : (
                  <a
                    href={`${kontoDateiAdresse(id, "saldenbestaetigung", seite, zeitraum, rechnungId)}&download`}
                    aria-label={`PDF: Saldenbestätigung für ${name}`}
                  >
                    PDF
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Bewegungen({ zeitraum, konto }: Pick<Konto, "zeitraum" | "konto">) {
  return (
    <section className="card" aria-label="Bewegungen">
      <table className="report-table sticky-head stack-table">
        <thead>
          <tr>
            <th scope="col">Datum</th>
            <th scope="col">Vorgang</th>
            <th scope="col">Beleg</th>
            <th scope="col" className="num">
              Soll
            </th>
            <th scope="col" className="num">
              Haben
            </th>
            <th scope="col" className="num">
              Saldo
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="group-row">
            <td data-label="Datum">{formatDate(zeitraum.von)}</td>
            <td colSpan={4}>Saldo zu Beginn</td>
            <td className="num" data-label="Saldo">
              {formatEuro(konto.anfang)}
            </td>
          </tr>
          {konto.zeilen.map((z) => (
            <tr key={z.id}>
              <td data-label="Datum">{formatDate(z.datum)}</td>
              <td data-label="Vorgang">{z.text}</td>
              <td data-label="Beleg">
                <BelegLink ziel={z.ziel}>{z.beleg}</BelegLink>
              </td>
              <td className="num" data-label="Soll">
                {z.betrag > 0 ? formatEuro(z.betrag) : ""}
              </td>
              <td className="num" data-label="Haben">
                {z.betrag < 0 ? formatEuro(-z.betrag) : ""}
              </td>
              <td className="num" data-label="Saldo">
                {formatEuro(z.saldo)}
              </td>
            </tr>
          ))}
          {konto.zeilen.length === 0 && (
            <tr>
              <td colSpan={6} className="muted">
                Keine Bewegung in diesem Zeitraum.
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={3}>
              Saldo am {formatDate(zeitraum.bis)}
            </th>
            <td className="num" data-label="Soll">
              {formatEuro(konto.soll)}
            </td>
            <td className="num" data-label="Haben">
              {formatEuro(konto.haben)}
            </td>
            <td className="num" data-label="Saldo">
              {formatEuro(konto.ende)}
            </td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}
