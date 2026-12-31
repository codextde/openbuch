import { auslagenSumme, formatEuro, formatQuantity, REISEKOSTEN_ARTEN, REISEPOSTEN, REISETAG_LABEL } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { formatDate } from "../../lib/format.ts";
import type { getReise } from "../../server/functions/reisen.ts";

/* Eine gebuchte Reise: was abgerechnet ist, Tag für Tag */

export type Reise = NonNullable<Awaited<ReturnType<typeof getReise>>>;

interface Zeile {
  key: string;
  datum: string;
  text: ReactNode;
  info?: string;
  betrag: number;
}

function Tabelle({ titel, zeilen, summe }: { titel: string; zeilen: Zeile[]; summe: number }) {
  if (zeilen.length === 0) return null;
  const id = `reise-${titel.toLowerCase().replaceAll(/[^a-zäöü]+/g, "-")}`;
  return (
    <section className="card stack" aria-labelledby={id}>
      <h2 id={id} style={{ margin: 0 }}>
        {titel}
      </h2>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Tag</th>
            <th scope="col">Wofür</th>
            <th scope="col" className="num">
              Betrag
            </th>
          </tr>
        </thead>
        <tbody>
          {zeilen.map((z) => (
            <tr key={z.key}>
              <td data-label="Tag">{formatDate(z.datum)}</td>
              <th scope="row" data-label="Wofür">
                {z.text}
                {z.info && <span className="small muted reise-zeile-info">{z.info}</span>}
              </th>
              <td className="num" data-label="Betrag">
                {formatEuro(z.betrag)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>
              Summe
            </th>
            <td className="num">{formatEuro(summe)}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

export function Abrechnung({ d }: { d: Reise }) {
  const { tage, fahrten, naechte, ausgaben, summen } = d.reise.abrechnung;
  const kuerzung = (t: (typeof tage)[number]) => (t.kuerzung > 0 ? `${formatEuro(t.satz)} − ${formatEuro(t.kuerzung)} für gestellte Mahlzeiten` : null);
  const weitere = [
    ...naechte.map((n, i) => ({ key: `n${i}`, datum: n.datum, text: n.text, betrag: n.betrag })),
    ...ausgaben.map((x, i) => ({
      key: `a${i}`,
      datum: x.datum,
      text: x.text || REISEKOSTEN_ARTEN[x.art],
      info: x.text ? REISEKOSTEN_ARTEN[x.art] : "",
      betrag: x.betrag,
    })),
  ];
  return (
    <>
      <Tabelle
        titel={REISEPOSTEN.verpflegung}
        summe={summen.verpflegung}
        zeilen={tage.map((t) => ({
          key: t.datum,
          datum: t.datum,
          text: `${t.art ? REISETAG_LABEL[t.art] : "Keine Pauschale"}${t.ort ? `, ${t.ort}` : ""}`,
          info: [t.grund, kuerzung(t)].filter(Boolean).join(". "),
          betrag: t.betrag,
        }))}
      />
      <Tabelle
        titel={REISEPOSTEN.kilometer}
        summe={summen.kilometer}
        zeilen={fahrten.map((f, i) => ({
          key: `f${i}`,
          datum: f.datum,
          text: f.strecke,
          info: `${formatQuantity(f.km)} km zu ${formatEuro(f.satz)}`,
          betrag: f.betrag,
        }))}
      />
      <Tabelle titel="Übernachtung und weitere Kosten" summe={weitere.reduce((s, x) => s + x.betrag, 0)} zeilen={weitere} />
      <Tabelle
        titel="Belege zur Reise"
        summe={d.belege.reduce((s, b) => s + b.betrag, 0)}
        zeilen={d.belege.map((b) => ({
          key: b.documentId,
          datum: b.datum,
          text: (
            <Link to="/belege/$id" params={{ id: b.documentId }}>
              {b.text}
            </Link>
          ),
          info: b.ausgelegt ? "Ausgelegt, mit der Reise erstattet" : "Vom Betrieb bezahlt",
          betrag: b.betrag,
        }))}
      />
    </>
  );
}

export const gesamtbetrag = (d: Reise): number => d.reise.gesamt + auslagenSumme(d.belege);
