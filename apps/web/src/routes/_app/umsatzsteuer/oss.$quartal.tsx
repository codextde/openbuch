import { formatEuro, formatPercent, landName, ossQuartalAus, ossQuartalKey, ossQuartalTage, ossQuartalText } from "@haben/core";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { Icon } from "../../../components/Icon.tsx";
import { ScrollTable } from "../../../components/ScrollTable.tsx";
import { OssAbgabe } from "../../../components/umsatzsteuer/OssAbgabe.tsx";
import { OssStatus } from "../../../components/umsatzsteuer/OssStatus.tsx";
import { formatDate } from "../../../lib/format.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getOssMeldung } from "../../../server/functions/oss.ts";
import styles from "../../../styles/auswertungen.css?url";

export const Route = createFileRoute("/_app/umsatzsteuer/oss/$quartal")({
  loader: async ({ params }) => {
    const quartal = ossQuartalAus(params.quartal);
    if (!quartal) throw notFound();
    return { quartal, ...(await getOssMeldung({ data: params.quartal })) };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(`One-Stop-Shop ${loaderData ? ossQuartalText(loaderData.quartal) : ""}`) }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: OssQuartalPage,
});

type Meldung = Awaited<ReturnType<typeof getOssMeldung>>["meldung"] & object;

const BELEG = {
  rechnung: "",
  storno: "Storno ",
  korrektur: "Korrektur ",
  skonto: "Skonto zu ",
  forderungsausfall: "Ausfall zu ",
  zahlung: "Zahlung vom ",
  bareinnahme: "Bareinnahme vom ",
} as const;

/** Erklärung eines Kalendervierteljahrs: Zeilen wie im Portal, Berichtigungen früherer Quartale, Dateien und der Vermerk der Abgabe */
function OssQuartalPage() {
  const { heute, quartal, meldung } = Route.useLoaderData();
  const key = ossQuartalKey(quartal);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            Umsatzsteuer › <Link to="/umsatzsteuer/oss">One-Stop-Shop</Link>
          </div>
          <h1>{ossQuartalText(quartal)}</h1>
        </div>
        {meldung && (
          <div className="actions">
            <a className="btn" href={`/api/oss/${key}/pdf`} download>
              PDF
            </a>
            <a className="btn" href={`/api/oss/${key}/csv`} download>
              CSV
            </a>
          </div>
        )}
      </div>
      {meldung ? <Erklaerung meldung={meldung} heute={heute} /> : <KeineMeldung beginn={ossQuartalTage(quartal).von} heute={heute} />}
    </>
  );
}

function KeineMeldung({ beginn, heute }: { beginn: string; heute: string }) {
  return (
    <section className="card">
      <p style={{ margin: 0 }}>
        {beginn > heute
          ? `Das Quartal beginnt erst am ${formatDate(beginn)}.`
          : "Für dieses Quartal gibst du keine Erklärung ab: Du warst beim BZSt nicht angemeldet, und Umsätze mit der Steuer des Ziellands gibt es nicht."}
      </p>
    </section>
  );
}

function Erklaerung({ meldung, heute }: { meldung: Meldung; heute: string }) {
  return (
    <>
      {meldung.hinweise.map((h) => (
        <div key={h.text} className={`banner ${h.tone === "info" ? "banner-info" : h.tone === "warning" ? "banner-warn" : ""}`} role="status">
          <Icon name={h.tone === "info" ? "info" : "alert"} />
          <span>
            {h.text} {h.link && <Link to={h.link}>Ansehen</Link>}
          </span>
        </div>
      ))}
      <Ergebnis meldung={meldung} heute={heute} />
      <Zeilen meldung={meldung} />
      {meldung.berichtigungen.length > 0 && <Berichtigungen meldung={meldung} />}
      <OssAbgabe meldung={meldung} heute={heute} />
      <Belege meldung={meldung} />
    </>
  );
}

function Ergebnis({ meldung, heute }: { meldung: Meldung; heute: string }) {
  return (
    <section className="card" aria-labelledby="oss-ergebnis">
      <h2 id="oss-ergebnis">Zu zahlen: {formatEuro(meldung.zahlung.betrag)}</h2>
      <OssStatus stand={meldung} laeuft={!meldung.vorbei} heute={heute} />
      <p className="small muted" style={{ margin: 0 }}>
        Erklärung und Zahlung müssen bis zum {formatDate(meldung.frist)} beim BZSt und der Bundeskasse sein (§ 18j Abs. 4 UStG), auch wenn das ein Wochenende
        ist. Das Kassenzeichen nennt das Portal nach der Abgabe.
        {meldung.zahlung.betrag === 0 &&
          meldung.zeilen.length === 0 &&
          meldung.berichtigungen.length === 0 &&
          " Ohne Umsätze gibst du eine Nullmeldung im Formular ab."}
      </p>
      {meldung.zahlung.erstattungen.length > 0 && (
        <p className="small" style={{ margin: 0 }}>
          Guthaben erstattet das Land selbst, es mindert die Zahlung nicht:{" "}
          {meldung.zahlung.erstattungen.map((e) => `${landName(e.land)} ${formatEuro(e.betrag)}`).join(", ")}.
        </p>
      )}
    </section>
  );
}

function Zeilen({ meldung: { zeilen } }: { meldung: Meldung }) {
  const summe = (feld: "netto" | "steuer") => formatEuro(zeilen.reduce((s, z) => s + z[feld], 0));
  return (
    <section className="card" aria-labelledby="oss-zeilen">
      <h2 id="oss-zeilen">Umsätze je Land und Steuersatz</h2>
      {zeilen.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Keine Umsätze in diesem Quartal.
        </p>
      ) : (
        <ScrollTable className="report-table">
          <caption className="visually-hidden">Zeilen der Erklärung</caption>
          <thead>
            <tr>
              <th scope="col">Land</th>
              <th scope="col">Art</th>
              <th scope="col" className="num">
                Satz
              </th>
              <th scope="col" className="num">
                Netto
              </th>
              <th scope="col" className="num">
                Steuer
              </th>
            </tr>
          </thead>
          <tbody>
            {zeilen.map((z) => (
              <tr key={`${z.satzart}${z.land}${z.satz}`}>
                <th scope="row">{landName(z.land)}</th>
                <td>{z.satzart === 3 ? "Ware aus Deutschland" : "Dienstleistung"}</td>
                <td className="num">
                  {formatPercent(z.satz)} {z.typ === "STANDARD" ? "" : "ermäßigt"}
                </td>
                <td className="num">{formatEuro(z.netto)}</td>
                <td className="num">{formatEuro(z.steuer)}</td>
              </tr>
            ))}
            <tr className="subtotal-row">
              <th scope="row" colSpan={3}>
                Zusammen
              </th>
              <td className="num">{summe("netto")}</td>
              <td className="num">{summe("steuer")}</td>
            </tr>
          </tbody>
        </ScrollTable>
      )}
    </section>
  );
}

function Berichtigungen({ meldung: { berichtigungen } }: { meldung: Meldung }) {
  return (
    <section className="card" aria-labelledby="oss-berichtigungen">
      <h2 id="oss-berichtigungen">Berichtigungen früherer Quartale</h2>
      <ScrollTable className="report-table">
        <caption className="visually-hidden">Steuer je Land, bisher erklärt und richtig</caption>
        <thead>
          <tr>
            <th scope="col">Quartal</th>
            <th scope="col">Land</th>
            <th scope="col" className="num">
              Bisher erklärt
            </th>
            <th scope="col" className="num">
              Richtig
            </th>
          </tr>
        </thead>
        <tbody>
          {berichtigungen.map((b) => (
            <tr key={`${ossQuartalKey(b)}${b.land}`}>
              <th scope="row">{ossQuartalText(b)}</th>
              <td>{landName(b.land)}</td>
              <td className="num">{formatEuro(b.bisher)}</td>
              <td className="num">{formatEuro(b.berichtigt)}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      <p className="small muted" style={{ margin: 0 }}>
        Storno, Korrektur, Skonto und nachgetragene Rechnungen zu einem schon abgegebenen Quartal. Im Portal trägst du die richtige Steuer des Landes ein, nicht
        den Unterschied. Das geht drei Jahre lang.
      </p>
    </section>
  );
}

function Belege({ meldung: { belege, meldung, bis } }: { meldung: Meldung }) {
  if (belege.length === 0) return null;
  return (
    <section className="card" aria-labelledby="oss-belege">
      <h2 id="oss-belege">Belege dahinter</h2>
      {meldung && (
        <p className="small muted" style={{ margin: 0 }}>
          Heutiger Stand; was sich nach der Abgabe geändert hat, steht als Berichtigung in der nächsten Erklärung nach dem{" "}
          {ossQuartalText(ossQuartalAus(ossQuartalKey(meldung))!)}.
        </p>
      )}
      <ScrollTable className="report-table">
        <caption className="visually-hidden">Umsätze mit Leistung bis {formatDate(bis)}</caption>
        <thead>
          <tr>
            <th scope="col">Beleg</th>
            <th scope="col">Leistung</th>
            <th scope="col">Land</th>
            <th scope="col" className="num">
              Netto
            </th>
            <th scope="col" className="num">
              Steuer
            </th>
          </tr>
        </thead>
        <tbody>
          {belege.map((b, i) => (
            <tr key={i}>
              <th scope="row">
                {BELEG[b.art]}
                {b.invoiceId ? (
                  <Link to="/rechnungen/$id" params={{ id: b.invoiceId }}>
                    {b.nummer}
                  </Link>
                ) : b.transactionId ? (
                  <Link to="/bank" search={{ umsatz: b.transactionId, konto: "alle", filter: "alle" }}>
                    {b.nummer}
                  </Link>
                ) : (
                  <Link to="/kasse">{b.nummer}</Link>
                )}
              </th>
              <td>{formatDate(b.tag)}</td>
              <td>
                {landName(b.land)} {formatPercent(b.satz)}
              </td>
              <td className="num">{formatEuro(b.netto)}</td>
              <td className="num">{formatEuro(b.steuer)}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
    </section>
  );
}
