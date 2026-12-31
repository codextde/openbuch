import {
  currentMonth,
  formatEuro,
  JOURNAL_BETRIEB,
  JOURNAL_PERSON,
  type JournalAbgleich,
  type JournalWerte,
  journalZeitraum,
  lohnKostenstelleText,
  type LohnjournalDaten,
  MONTHS,
  monatsname,
} from "@haben/core";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Fragment, useId } from "react";
import { z } from "zod/mini";
import { ScrollBox, ScrollTable } from "../../../components/ScrollTable.tsx";
import { Status } from "../../../components/Status.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { IM_KALENDERJAHR, KALENDERJAHR, naheJahre, zeitraumSchritt } from "../../../lib/jahre.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getLohnjournal } from "../../../server/functions/lohn-journal.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohnjournal: alle Abrechnungen eines Monats oder Jahres nebeneinander (docs/lohn-journal.md) */

export const Route = createFileRoute("/_app/lohn/journal")({
  // Ohne Monat gilt das ganze Jahr, ohne beides der laufende Monat
  validateSearch: z.object({
    jahr: z.optional(z.int().check(z.minimum(2000), z.maximum(2100))),
    monat: z.optional(z.int().check(z.minimum(1), z.maximum(12))),
  }),
  loaderDeps: ({ search }) => {
    const { year, month } = currentMonth();
    return search.jahr === undefined ? { jahr: year, monat: search.monat ?? month } : { jahr: search.jahr, monat: search.monat ?? null };
  },
  // Jeder Abruf steht im Protokoll der Zugriffe; über einen Link zu fahren ist keiner
  preload: false,
  loader: ({ deps }) => getLohnjournal({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Lohnjournal") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: LohnjournalPage,
});

const ZEITRAEUME = [{ value: String(KALENDERJAHR), label: "Ganzes Jahr" }, ...MONTHS.map((name, i) => ({ value: String(i + 1), label: name }))];

/** `code` ist der Monat oder das ganze Jahr */
const suche = (jahr: number, code: number) => ({ jahr, ...(code === KALENDERJAHR ? {} : { monat: code }) });

function ZeitraumWahl({ jahr, monat }: Pick<LohnjournalDaten, "jahr" | "monat">) {
  const navigate = useNavigate();
  const code = monat ?? KALENDERJAHR;
  const zurueck = zeitraumSchritt({ jahr, code }, -1, IM_KALENDERJAHR);
  const vor = zeitraumSchritt({ jahr, code }, 1, IM_KALENDERJAHR);
  const gehe = (j: number, c: number) => void navigate({ to: "/lohn/journal", search: suche(j, c) });
  return (
    <Zeitraumwahl
      label="Zeitraum wählen"
      zurueck={zurueck ? { label: zurueck.label, link: { to: "/lohn/journal", search: suche(zurueck.ziel.jahr, zurueck.ziel.code) } } : null}
      vor={vor ? { label: vor.label, link: { to: "/lohn/journal", search: suche(vor.ziel.jahr, vor.ziel.code) } } : null}
    >
      <ZeitraumAuswahl label="Monat oder ganzes Jahr" wert={String(code)} optionen={ZEITRAEUME} onWahl={(c) => gehe(jahr, Number(c))} />
      <JahrAuswahl jahr={jahr} jahre={naheJahre(jahr)} onWahl={(j) => gehe(j, code)} />
    </Zeitraumwahl>
  );
}

type Spalten = Partial<Record<keyof JournalWerte, string>>;

function Zellen({ werte, spalten }: { werte: JournalWerte; spalten: Spalten }) {
  return (Object.entries(spalten) as [keyof JournalWerte, string][]).map(([k, name]) => (
    <td key={k} className="num" data-label={name}>
      {formatEuro(werte[k])}
    </td>
  ));
}

function JournalTabelle({ data, titel, alle }: { data: LohnjournalDaten; titel: string; alle: Spalten }) {
  const id = useId();
  const { gruppen, summe } = data.journal;
  // Spalten ohne einen einzigen Betrag fehlen hier; PDF und CSV haben immer alle
  const spalten: Spalten = Object.fromEntries(
    Object.entries(alle).filter(([k]) => gruppen.some((g) => g.zeilen.some((z) => z.werte[k as keyof JournalWerte] !== 0))),
  );
  const jeStelle = gruppen.length > 1;
  const breite = Object.keys(spalten).length + 1;
  return (
    <section className="card stack" aria-labelledby={id}>
      <h2 id={id} style={{ margin: 0 }}>
        {titel}
      </h2>
      <ScrollBox label={titel}>
        <table className="report-table stack-table lohnjournal" aria-labelledby={id}>
          <thead>
            <tr>
              <th scope="col">Person</th>
              {Object.entries(spalten).map(([k, name]) => (
                <th key={k} scope="col" className="num">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {gruppen.map((g) => (
              <Fragment key={g.kostenstelle}>
                {jeStelle && (
                  <tr className="group-row">
                    <th scope="rowgroup" colSpan={breite}>
                      {lohnKostenstelleText(g.kostenstelle, data.kostenstellen)}
                    </th>
                  </tr>
                )}
                {g.zeilen.map((z) => (
                  <tr key={z.personalnummer}>
                    <th scope="row">
                      {z.name} <span className="small muted">Nr. {z.personalnummer}</span>
                    </th>
                    <Zellen werte={z.werte} spalten={spalten} />
                  </tr>
                ))}
                {jeStelle && (
                  <tr className="subtotal-row">
                    <th scope="row">Summe {lohnKostenstelleText(g.kostenstelle, data.kostenstellen)}</th>
                    <Zellen werte={g.summe} spalten={spalten} />
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Summe</th>
              <Zellen werte={summe} spalten={spalten} />
            </tr>
          </tfoot>
        </table>
      </ScrollBox>
    </section>
  );
}

const JE_MONAT = { brutto: "Brutto", netto: "Netto", auszahlung: "Auszahlung", kosten: "Kosten gesamt" } as const;

function Monate({ data }: { data: LohnjournalDaten }) {
  const id = useId();
  if (data.monat !== null || data.journal.monate.length < 2) return null;
  return (
    <section className="card stack" aria-labelledby={id}>
      <h2 id={id} style={{ margin: 0 }}>
        Je Monat
      </h2>
      <ScrollTable className="report-table stack-table" aria-labelledby={id}>
        <thead>
          <tr>
            <th scope="col">Monat</th>
            <th scope="col" className="num">
              Personen
            </th>
            {Object.values(JE_MONAT).map((name) => (
              <th key={name} scope="col" className="num">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.journal.monate.map((m) => (
            <tr key={m.monat}>
              <th scope="row">
                <Link to="/lohn/journal" search={{ jahr: data.jahr, monat: m.monat }}>
                  {monatsname(data.jahr, m.monat)}
                </Link>
              </th>
              <td className="num" data-label="Personen">
                {m.personen}
              </td>
              <Zellen werte={m.werte} spalten={JE_MONAT} />
            </tr>
          ))}
        </tbody>
      </ScrollTable>
    </section>
  );
}

function Abgleich({ zeilen }: { zeilen: readonly JournalAbgleich[] }) {
  const id = useId();
  const stimmt = zeilen.every((a) => a.abrechnungen === a.gebucht);
  return (
    <section className="card stack" aria-labelledby={id}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
        <h2 id={id} style={{ margin: 0 }}>
          Abgleich mit der Buchhaltung
        </h2>
        {stimmt ? (
          <Status tone="ok">Stimmt überein</Status>
        ) : (
          <Status tone="warn" emphasis="notice">
            Weicht ab
          </Status>
        )}
      </div>
      <ScrollTable className="report-table stack-table" aria-labelledby={id}>
        <thead>
          <tr>
            <th scope="col">Verbindlichkeit</th>
            <th scope="col" className="num">
              Nach den Abrechnungen
            </th>
            <th scope="col" className="num">
              Gebucht
            </th>
          </tr>
        </thead>
        <tbody>
          {zeilen.map((a) => (
            <tr key={a.konto}>
              <th scope="row">
                <span className="mono small muted">{a.konto}</span> {a.name}
              </th>
              <td className="num" data-label="Abrechnungen">
                {formatEuro(a.abrechnungen)}
              </td>
              <td className="num" data-label="Gebucht">
                {formatEuro(a.gebucht)}
              </td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      {!stimmt && (
        <p className="small" style={{ margin: 0 }}>
          Meist ist eine ältere Abrechnung noch nicht gebucht oder in einem anderen Kontenrahmen. Unter <Link to="/lohn">Lohn</Link> steht an ihr dann{" "}
          <strong>Buchen</strong>.
        </p>
      )}
    </section>
  );
}

function LohnjournalPage() {
  const data = Route.useLoaderData();
  const leer = data.journal.gruppen.length === 0;
  const datei = `/api/lohn/journal/${data.jahr}/${data.monat ?? "jahr"}`;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn" search={data.monat === null ? {} : { jahr: data.jahr, monat: data.monat }}>
              Lohn
            </Link>
          </div>
          <h1>Lohnjournal {journalZeitraum(data)}</h1>
        </div>
        <div className="actions">
          <ZeitraumWahl jahr={data.jahr} monat={data.monat} />
          {!leer && (
            <>
              <a className="btn" href={`${datei}/pdf`}>
                PDF
              </a>
              <a className="btn" href={`${datei}/csv`}>
                CSV
              </a>
            </>
          )}
        </div>
      </div>
      <div className="stack">
        {data.entwuerfe.length > 0 && (
          <div className="banner banner-info" role="note">
            Noch nicht festgeschrieben und deshalb nicht enthalten: {data.entwuerfe.join(", ")}.
          </div>
        )}
        {leer ? (
          <section className="card">
            <p style={{ margin: 0 }}>
              {data.entwuerfe.length > 0 ? "Das Lohnjournal zeigt festgeschriebene Abrechnungen." : `Für ${journalZeitraum(data)} gibt es keine Abrechnung.`}{" "}
              <Link to="/lohn" search={data.monat === null ? {} : { jahr: data.jahr, monat: data.monat }}>
                Zur Lohnabrechnung
              </Link>
            </p>
          </section>
        ) : (
          <>
            <JournalTabelle data={data} titel="Vom Brutto zur Auszahlung" alle={JOURNAL_PERSON} />
            <JournalTabelle data={data} titel="Was der Betrieb trägt" alle={JOURNAL_BETRIEB} />
            <Monate data={data} />
            <Abgleich zeilen={data.abgleich} />
          </>
        )}
      </div>
    </>
  );
}
