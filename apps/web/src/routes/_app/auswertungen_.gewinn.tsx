import { AuswertungenReiter } from "../../openbuch/auswertungen/Reiter.tsx";
import { bwaAbweichungText, bwaZeitraumText, formatEuro, wirtschaftsjahrZu } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BwaKonten } from "../../components/BwaForm01.tsx";
import { zeitraeume } from "../../components/Ledger.tsx";
import { ScrollBox } from "../../components/ScrollTable.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { gewinnExport, type GewinnSuche, gewinnSuche } from "../../lib/gewinn-auswahl.ts";
import { artZuCode, codeZuArt, laufendesJahr, naheJahre, zeitraumSchritt } from "../../lib/jahre.ts";
import { siehtSeite } from "../../lib/rollen.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { getGewinnrechnung } from "../../server/functions/gewinn.ts";
import type { Gewinnrechnung, GewinnZeile } from "../../server/modules/auswertungen/index.ts";
import styles from "../../styles/auswertungen.css?url";
import { ZeileDetails } from "./-bwa-vorgang.tsx";

/*
 * EÜR bzw. GuV neben dem Vorjahr, für Jahr, Quartal oder Monat. Jede Zeile öffnet, was in ihr steht, wie in der BWA; die Auswahl steht in
 * der Adresse (lib/gewinn-auswahl.ts, auch für den Export).
 */

export const Route = createFileRoute("/_app/auswertungen_/gewinn")({
  validateSearch: gewinnSuche,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getGewinnrechnung({ data: deps }),
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData?.bericht.art === "bilanz" ? "GuV" : "EÜR") }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: GewinnPage,
});

function GewinnPage() {
  const { wahl, bericht, offen, gezeigt } = Route.useLoaderData();
  const { user, wirtschaftsjahr: wj } = Route.useRouteContext();
  const navigate = Route.useNavigate();
  const { jahr, art, zeitraum } = wahl;
  const euer = bericht.art === "euer";
  const kurz = euer ? "EÜR" : "GuV";
  const neu = (s: Partial<GewinnSuche>) => void navigate({ search: { jahr, zeitraum: art, ...s } });
  const schritt = (richtung: 1 | -1) => {
    const s = zeitraumSchritt({ jahr, code: artZuCode(art) }, richtung, wj);
    return s && { label: s.label, link: { to: "/auswertungen/gewinn" as const, search: { jahr: s.ziel.jahr, zeitraum: codeZuArt(s.ziel.code) } } };
  };
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/auswertungen" search={{ jahr }}>
              Auswertungen
            </Link>{" "}
            › {euer ? "Zufluss und Abfluss" : "Periodengerecht"}
          </div>
          <h1>
            {kurz} {bwaZeitraumText(zeitraum)}
          </h1>
        </div>
        <div className="actions">
          <Zeitraumwahl label="Zeitraum wählen" zurueck={schritt(-1)} vor={schritt(1)}>
            <ZeitraumAuswahl label="Zeitraum" wert={art} optionen={zeitraeume(jahr, wj.beginnMonat)} onWahl={(wert) => neu({ zeitraum: wert })} />
            <JahrAuswahl jahr={jahr} jahre={naheJahre(jahr, laufendesJahr(wj.beginnMonat))} wj={wj} onWahl={(j) => neu({ jahr: j })} />
          </Zeitraumwahl>
          {(["csv", "pdf"] as const).map((format) => (
            <a key={format} className="btn" href={gewinnExport(format, wahl)} download>
              {format.toUpperCase()}
            </a>
          ))}
        </div>
      </div>
      <AuswertungenReiter aktiv="gewinn" jahr={jahr} />
      {!bericht.vergleich && (
        <div className="banner banner-info" role="note">
          Das Vorjahr steht nicht daneben, weil dort eine andere Gewinnermittlung gilt.
        </div>
      )}
      <section className="card">
        <h2>{euer ? "Einnahmen-Überschuss-Rechnung" : "Gewinn- und Verlustrechnung"}</h2>
        <p className="small muted">
          {euer
            ? "Nach Zufluss und Abfluss, mit vereinnahmter Umsatzsteuer und gezahlter Vorsteuer wie in der Anlage EÜR."
            : "Gliederung nach § 275 Abs. 5 HGB, aus den Buchungen des Zeitraums."}{" "}
          Abschreibungen stehen anteilig aus dem Anlagenverzeichnis darin. Eine Zeile öffnet, was in ihr steht.
          {euer && art === "jahr" && (
            <>
              {" "}
              Mit den Feldern der Steuererklärung:{" "}
              <a href={gewinnExport("pdf", wahl, { vordruck: true })} download>
                Zeilen der Anlage EÜR als PDF
              </a>
            </>
          )}
        </p>
        <GewinnTabelle bericht={bericht} offen={offen?.key} />
      </section>
      {offen && gezeigt && (
        <>
          {"konten" in gezeigt.details ? (
            <BwaKonten
              titel={`${offen.label} · ${bwaZeitraumText(gezeigt.zeitraum)}`}
              zeitraum={gezeigt.zeitraum}
              konten={gezeigt.details.konten}
              anlagen={gezeigt.details.anlagen}
              rolle={user.role}
              wirtschaftsjahrBeginn={wj.beginnMonat}
            />
          ) : (
            <ZeileDetails
              titel={`${offen.label} · ${bwaZeitraumText(gezeigt.zeitraum)}`}
              jahr={wirtschaftsjahrZu(gezeigt.zeitraum.bis, wj).jahr}
              gruppen={gezeigt.details.gruppen}
              rolle={user.role}
            />
          )}
          <div className="actions">
            {(["csv", "pdf"] as const).map((format) => (
              <a key={format} className="btn" href={gewinnExport(format, wahl, { position: offen.key })} download>
                Diese Zeile als {format.toUpperCase()}
              </a>
            ))}
          </div>
        </>
      )}
      {!euer && siehtSeite(user.role, "/abschluss") && (
        <p className="small muted">
          Die Bilanz steht unter{" "}
          <Link to="/abschluss/$jahr" params={{ jahr: String(jahr) }}>
            Jahresabschluss
          </Link>
          .
        </p>
      )}
    </>
  );
}

function GewinnTabelle({ bericht, offen }: { bericht: Gewinnrechnung; offen: string | undefined }) {
  const titel = `${bericht.art === "euer" ? "EÜR" : "GuV"} ${bwaZeitraumText(bericht.zeitraum)}`;
  return (
    <ScrollBox label={titel}>
      <table className="report-table euer-table">
        <caption className="visually-hidden">{titel}</caption>
        <thead>
          <tr>
            <th scope="col">Position</th>
            <th scope="col" className="num">
              {bwaZeitraumText(bericht.zeitraum, true)}
            </th>
            {bericht.vergleich && (
              <>
                <th scope="col" className="num">
                  {bwaZeitraumText(bericht.vergleich, true)}
                </th>
                <th scope="col" className="num">
                  Abweichung
                </th>
                <th scope="col" className="num">
                  in %
                </th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {bericht.zeilen.map((z) => (
            <Zeile key={z.key} zeile={z} spalten={bericht.vergleich ? 5 : 2} offen={z.key === offen} />
          ))}
        </tbody>
      </table>
    </ScrollBox>
  );
}

function Zeile({ zeile: z, spalten, offen }: { zeile: GewinnZeile; spalten: number; offen: boolean }) {
  if (z.art === "titel")
    return (
      <tr className="euer-section">
        <th scope="rowgroup" colSpan={spalten}>
          {z.label}
        </th>
      </tr>
    );
  // Hat nur das Vorjahr einen Betrag, öffnet die Zeile dessen Vorgänge (gewinnZeile)
  const leer = z.betrag === 0 && !z.vorjahr;
  const klasse = z.art === "summe" ? "euer-total" : z.art === "ergebnis" ? "euer-result" : leer ? "euer-zero" : undefined;
  const leise = z.art === "nachrichtlich" ? "num muted" : "num";
  return (
    <tr className={klasse}>
      <th scope="row" className={z.art === "zeile" ? "euer-label" : z.art === "nachrichtlich" ? "muted" : undefined}>
        {z.art === "zeile" && !leer ? (
          <Link
            from="/auswertungen/gewinn"
            to="/auswertungen/gewinn"
            search={(s) => ({ ...s, position: offen ? undefined : z.key })}
            hash={offen ? undefined : "details"}
            resetScroll={!offen}
            aria-expanded={offen}
          >
            {z.label}
          </Link>
        ) : (
          z.label
        )}
        {z.note && <span className="small muted"> · {z.note}</span>}
      </th>
      <td className={leise}>{formatEuro(z.betrag)}</td>
      {spalten > 2 && (
        <>
          <td className={leise}>{formatEuro(z.vorjahr ?? 0)}</td>
          <td className={leise}>{formatEuro(z.abweichung?.betrag ?? 0)}</td>
          <td className={leise}>{bwaAbweichungText(z.abweichung?.prozent ?? null)}</td>
        </>
      )}
    </tr>
  );
}
