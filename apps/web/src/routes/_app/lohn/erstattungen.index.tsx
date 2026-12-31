import { ERSTATTUNG_ARTEN, formatEuro } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Accordion } from "../../../components/Accordion.tsx";
import { ERSTATTUNG_STATUS, type ErstattungZeile } from "../../../components/erstattungen/typen.ts";
import { EinklappAbschnitt } from "../../../components/firma/EinklappAbschnitt.tsx";
import { Status } from "../../../components/Status.tsx";
import { formatDate } from "../../../lib/format.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getErstattungen } from "../../../server/functions/lohn-erstattung.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohn › Erstattungen: was die Krankenkassen aus den Umlagen U1 und U2 zurückzahlen (docs/lohn-erstattung.md) */

export const Route = createFileRoute("/_app/lohn/erstattungen/")({
  loader: () => getErstattungen(),
  head: () => ({ meta: [{ title: tabTitel("Erstattungen der Krankenkasse") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ErstattungenPage,
});

function Tabelle({ zeilen }: { zeilen: readonly ErstattungZeile[] }) {
  return (
    <table className="report-table stack-table">
      <thead>
        <tr>
          <th scope="col">Monat</th>
          <th scope="col">Name</th>
          <th scope="col">Wofür</th>
          <th scope="col">Krankenkasse</th>
          <th scope="col" className="num">
            Betrag
          </th>
          <th scope="col">Stand</th>
        </tr>
      </thead>
      <tbody>
        {zeilen.map((z) => (
          <tr key={`${z.abwesenheitId}-${z.monat}`}>
            <td data-label="Monat">
              <Link to="/lohn/erstattungen/$id" params={{ id: z.abwesenheitId }} search={{ monat: z.monat }}>
                {z.monatName}
              </Link>
            </td>
            <th scope="row" data-label="Name">
              {z.name}
            </th>
            <td data-label="Wofür">
              {ERSTATTUNG_ARTEN[z.art].titel}
              <span className="small muted" style={{ display: "block" }}>
                {z.von === z.bis ? formatDate(z.von) : `${formatDate(z.von)} bis ${formatDate(z.bis)}`}
              </span>
            </td>
            <td data-label="Krankenkasse">{z.kasse.name}</td>
            <td className="num" data-label="Betrag">
              {z.antrag ? formatEuro(z.antrag.betrag) : z.betrag === null ? "von Hand" : formatEuro(z.betrag)}
            </td>
            <td data-label="Stand">
              <Status {...ERSTATTUNG_STATUS[z.status]} detail={z.antrag ? `am ${formatDate(z.antrag.beantragtAm)}` : undefined}>
                {ERSTATTUNG_STATUS[z.status].text}
              </Status>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ErstattungenPage() {
  const { zeilen } = Route.useLoaderData();
  const [offen, setOffen] = useState(false);
  const laufend = zeilen.filter((z) => z.status !== "erhalten");
  const fertig = zeilen.filter((z) => z.status === "erhalten");
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › Erstattungen
          </div>
          <h1>Erstattungen der Krankenkasse</h1>
        </div>
      </div>
      <div className="stack">
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Von dem, was du bei Krankheit weiterzahlst, erstattet die Krankenkasse einen Teil (Umlage U1), bei Mutterschaft alles (Umlage U2). OpenBuch rechnet
          den Betrag aus den festgeschriebenen Abrechnungen; den Antrag stellst du mit den Werten im SV-Meldeportal.
        </p>
        <section className="card stack" aria-labelledby="erstattungen-heading">
          <h2 id="erstattungen-heading" style={{ margin: 0 }}>
            Offen
          </h2>
          {laufend.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              {fertig.length === 0
                ? "Noch nichts zu erstatten. Hier erscheint jede eingetragene Krankheit, jedes Beschäftigungsverbot und jeder Mutterschutz, sobald der Monat festgeschrieben ist."
                : "Alles beantragt und eingegangen."}
            </p>
          ) : (
            <Tabelle zeilen={laufend} />
          )}
          {fertig.length > 0 && (
            <Accordion inKarte>
              <EinklappAbschnitt id="erstattungen-fertig" titel="Erhalten" kurz={String(fertig.length)} offen={offen} onOffen={setOffen}>
                <Tabelle zeilen={fertig} />
              </EinklappAbschnitt>
            </Accordion>
          )}
        </section>
      </div>
    </>
  );
}
