import { type BwaForm, bwaAnteilText, bwaZeitraumText, FORM01_ZEILEN, FORM43_ZEILEN, formatEuro, type WirtschaftsjahrEinstellung } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { ansichtenFuer, BWA_ANSICHT_NAME, type BwaAnsicht, bwaZeitraumSuche } from "../lib/bwa-ansichten.ts";
import { euroAxis } from "../lib/chart.ts";
import { BETRAG_ZELLE } from "../lib/privatmodus.ts";
import type { BwaAnsichtSpalte, BwaAnsichtZeile } from "../server/modules/auswertungen/index.ts";
import { ScrollBox } from "./ScrollTable.tsx";

/** Ab so vielen Spalten stehen die Monate in ganzen Euro, auf den Cent genau zeigt sie die geöffnete Zeile */
const GANZE_EURO_AB = 9;
const ZEILEN: ReadonlySet<string> = new Set([...FORM43_ZEILEN, ...FORM01_ZEILEN]);

/** Wechsel zwischen der BWA mit Vergleich und ihren weiteren Ansichten; Jahr und Zeitraum bleiben */
export function BwaAnsichtWechsel({
  aktiv,
  form,
  jahr,
  zeitraum,
  leer,
}: {
  aktiv: BwaAnsicht | null;
  form: BwaForm;
  jahr: number;
  zeitraum: string;
  leer: 1 | undefined;
}) {
  const klasse = (an: boolean) => ({ className: an ? "chip active" : "chip", "aria-current": an ? ("page" as const) : undefined });
  return (
    <nav aria-label="Ansicht der BWA" className="chip-row">
      <Link to="/auswertungen/bwa" search={{ jahr, zeitraum, leer }} activeOptions={{ exact: true, includeSearch: false }} {...klasse(aktiv === null)}>
        Zeitraum und Vergleich
      </Link>
      {ansichtenFuer(form).map((ansicht) => (
        <Link key={ansicht} to="/auswertungen/bwa/ansichten" search={{ ansicht, jahr, zeitraum, leer }} {...klasse(ansicht === aktiv)}>
          {BWA_ANSICHT_NAME[ansicht]}
        </Link>
      ))}
    </nav>
  );
}

/** Spalten und Zeilen einer Ansicht; ein Betrag öffnet die BWA seines Zeitraums mit den Buchungen der Zeile */
export function BwaAnsichtTabelle({
  titel,
  spalten,
  zeilen,
  einstellung,
}: {
  titel: string;
  spalten: BwaAnsichtSpalte[];
  zeilen: BwaAnsichtZeile[];
  einstellung: WirtschaftsjahrEinstellung;
}) {
  const ganze = spalten.length >= GANZE_EURO_AB;
  const text = (wert: number, i: number) => (ganze && i < spalten.length - 1 ? euroAxis.format(Math.round(wert / 100) + 0) : formatEuro(wert));
  return (
    <ScrollBox label={titel}>
      <table className="report-table euer-table plan-tabelle">
        <caption className="visually-hidden">{titel}</caption>
        <thead>
          <tr>
            <th scope="col">Position</th>
            {spalten.map((s, i) => (
              <th scope="col" className="num" key={`${i}/${s.titel}`}>
                {s.titel}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {zeilen.map((z) => (
            <tr key={z.key} className={z.art === "summe" ? "euer-total" : z.art === "ergebnis" ? "euer-result" : undefined}>
              <th scope="row" className={z.art === "zeile" ? "euer-label" : undefined}>
                {z.label}
              </th>
              {z.werte.map((wert, i) => {
                const spalte = spalten[i]!;
                return (
                  <td className="num" key={`${i}/${spalte.titel}`} {...(spalte.art === "prozent" ? {} : BETRAG_ZELLE)}>
                    {wert === null ? (
                      "–"
                    ) : spalte.art === "prozent" ? (
                      bwaAnteilText(wert)
                    ) : spalte.zeitraum && wert !== 0 && ZEILEN.has(z.key) ? (
                      <Link
                        to="/auswertungen/bwa"
                        search={{ ...bwaZeitraumSuche(spalte.zeitraum, einstellung), vergleich: "keiner", zeile: z.key }}
                        hash="details"
                        title={`${z.label}, ${bwaZeitraumText(spalte.zeitraum)} öffnen`}
                      >
                        {text(wert, i)}
                      </Link>
                    ) : (
                      text(wert + 0, i)
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollBox>
  );
}
