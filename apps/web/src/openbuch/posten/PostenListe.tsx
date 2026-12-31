import { type Cents, formatEuro, POSTEN_ARTEN, type PostenArt } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getPostenListe, kautionUebernehmenFn } from "../../server/functions/posten.ts";
import { useRecht } from "../rechte/use-recht.tsx";

/* Übersicht der sonstigen Posten: offene, ausgeglichene, Kautionen aus Rechnungen und geleistete Anzahlungen */

type Daten = Awaited<ReturnType<typeof getPostenListe>>;
type Zeile = Daten["posten"][number];

const TAG = 86_400_000;

/** „seit 3 Monaten“ sagt mehr als ein Datum: Es geht darum, was liegen geblieben ist */
export function alter(beginn: string, heute: string): string {
  const tage = Math.round((Date.parse(heute) - Date.parse(beginn)) / TAG);
  if (tage < 0) return "ab später";
  if (tage < 60) return tage === 1 ? "1 Tag" : `${tage} Tage`;
  const monate = Math.floor(tage / 30.44);
  return monate < 24 ? `${monate} Monate` : `${Math.floor(monate / 12)} Jahre`;
}

/** Offener Betrag mit dem, was daraus folgt */
export function Offen({ art, bestand, bewegungen }: { art: PostenArt; bestand: Cents; bewegungen: number }) {
  if (bestand === 0) return <span className="muted">{bewegungen === 0 ? "Noch nichts gebucht" : "Ausgeglichen"}</span>;
  return (
    <>
      {formatEuro(Math.abs(bestand))}
      <span className="small muted posten-info">{bestand > 0 ? (art === "durchlaufend" ? "weiterzugeben" : "zurückzuzahlen") : "zu bekommen"}</span>
    </>
  );
}

export function PostenTabelle({ titel, posten, heute }: { titel: string; posten: readonly Zeile[]; heute: string }) {
  return (
    <section className="card stack" aria-label={titel}>
      <h2>{titel}</h2>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Posten</th>
            <th scope="col">Mit wem</th>
            <th scope="col">Seit</th>
            <th scope="col" className="num">
              Offen
            </th>
          </tr>
        </thead>
        <tbody>
          {posten.map((p) => (
            <tr key={p.id}>
              <th scope="row" data-label="Posten">
                <Link to="/sonstige-posten/$id" params={{ id: p.id }}>
                  {p.bezeichnung}
                </Link>
                <span className="small muted posten-info">{POSTEN_ARTEN[p.art].label}</span>
                {p.auffaellig && (
                  <span className="posten-info">
                    <Status tone="warn" emphasis="notice">
                      {p.auffaellig}
                    </Status>
                  </span>
                )}
              </th>
              <td data-label="Mit wem">{p.partner || "–"}</td>
              <td data-label="Seit">
                {formatDate(p.beginn)}
                {p.bestand !== 0 && <span className="small muted posten-info">{alter(p.beginn, heute)}</span>}
              </td>
              <td className="num" data-label="Offen">
                <Offen {...p} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Kautionen, die mit einer eigenen Rechnung kamen: Erst als Posten lassen sie sich zurückzahlen oder einbehalten */
export function KautionenAusRechnungen({ kautionen }: { kautionen: Daten["kautionen"] }) {
  const navigate = useNavigate();
  const uebernehmen = useServerFn(kautionUebernehmenFn);
  const { busy, notice, run } = useAction();
  const darf = useRecht("buchhaltung");
  if (kautionen.length === 0) return null;
  const onUebernehmen = (invoiceId: string) =>
    void run(async () => {
      const { id } = await uebernehmen({ data: invoiceId });
      await navigate({ to: "/sonstige-posten/$id", params: { id } });
    });
  return (
    <section className="card stack" aria-labelledby="kautionen-heading">
      <h2 id="kautionen-heading">Kautionen aus deinen Rechnungen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Führ sie als Posten, dann kannst du sie zurückzahlen und bei einem Schaden einen Teil behalten.
      </p>
      <NoticeBanner notice={notice} />
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Rechnung</th>
            <th scope="col">Kunde</th>
            <th scope="col" className="num">
              Kaution
            </th>
            <th scope="col">
              <span className="visually-hidden">Aktion</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {kautionen.map((k) => (
            <tr key={k.invoiceId}>
              <th scope="row" data-label="Rechnung">
                <Link to="/rechnungen/$id" params={{ id: k.invoiceId }}>
                  {k.nummer}
                </Link>
                <span className="small muted posten-info">{formatDate(k.datum)}</span>
              </th>
              <td data-label="Kunde">{k.kunde || "–"}</td>
              <td className="num" data-label="Kaution">
                {formatEuro(k.kaution)}
              </td>
              <td className="posten-aktion">
                {!k.bezahlt ? (
                  <span className="small muted">Noch nicht bezahlt</span>
                ) : (
                  darf && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      aria-label={`Kaution aus ${k.nummer} als Posten führen`}
                      onClick={() => onUebernehmen(k.invoiceId)}
                    >
                      Als Posten führen
                    </button>
                  )
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Anzahlungen mit Rechnung: Sie stehen am Beleg, hier nur zum Nachsehen */
export function GeleisteteAnzahlungen({ anzahlungen }: { anzahlungen: Daten["anzahlungen"] }) {
  const belege = useRecht("belege", "lesen");
  if (anzahlungen.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="anzahlungen-heading">
      <h2 id="anzahlungen-heading">Geleistete Anzahlungen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Aus Belegen mit der Kategorie „Geleistete Anzahlung“. Kommt die Schlussrechnung, ziehst du sie dort ab.
      </p>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Lieferant</th>
            <th scope="col">Beleg</th>
            <th scope="col">Steuersatz</th>
            <th scope="col" className="num">
              Netto offen
            </th>
          </tr>
        </thead>
        <tbody>
          {anzahlungen.map((a) => (
            <tr key={`${a.documentId}-${a.taxRate}`}>
              <th scope="row" data-label="Lieferant">
                {a.lieferant}
              </th>
              <td data-label="Beleg">
                {belege ? (
                  <Link to="/belege/$id" params={{ id: a.documentId }}>
                    {a.text}
                  </Link>
                ) : (
                  a.text
                )}
                <span className="small muted posten-info">{formatDate(a.datum)}</span>
              </td>
              <td data-label="Steuersatz">{a.taxRate / 100} %</td>
              <td className="num" data-label="Netto offen">
                {formatEuro(a.net)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
