import { EU_SCHWELLE, formatEuro, ossQuartalKey, ossQuartalTage, ossQuartalText } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { ScrollTable } from "../../../components/ScrollTable.tsx";
import { OssAnmeldung } from "../../../components/umsatzsteuer/OssAnmeldung.tsx";
import { OssEinstellung } from "../../../components/umsatzsteuer/OssEinstellung.tsx";
import { OssStatus } from "../../../components/umsatzsteuer/OssStatus.tsx";
import { OssUnpassendListe } from "../../../components/umsatzsteuer/OssUnpassendListe.tsx";
import { OssDeutscheSteuerListe, OssDirektListe } from "../../../components/umsatzsteuer/OssZuKlaeren.tsx";
import { formatDate } from "../../../lib/format.ts";
import { OSS_BZST, ossGeltung } from "../../../lib/oss-seite.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getOss } from "../../../server/functions/oss.ts";
import styles from "../../../styles/auswertungen.css?url";

export const Route = createFileRoute("/_app/umsatzsteuer/oss/")({
  loader: () => getOss(),
  head: () => ({ meta: [{ title: tabTitel("One-Stop-Shop") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: OssPage,
});

type Data = Awaited<ReturnType<typeof getOss>>;

/** One-Stop-Shop, EU-Regelung (§ 18j UStG): was gilt, die Quartale mit ihrer Frist, Zahlungen und die Einstellung dahinter */
function OssPage() {
  const data = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Umsatzsteuer</div>
          <h1>One-Stop-Shop</h1>
        </div>
      </div>
      <Stand data={data} />
      <OssDeutscheSteuerListe rechnungen={data.ersetzen} />
      <OssDirektListe berichtigungen={data.direkt} />
      <OssUnpassendListe eintraege={data.unpassend} />
      {data.quartale.length > 0 && <Quartale data={data} />}
      {data.zahlungen.length > 0 && <Zahlungen zahlungen={data.zahlungen} />}
      <OssEinstellung
        eintraege={data.eintraege}
        registrierungen={data.registrierungen}
        heute={data.heute}
        schwelle={data.schwelle}
        gesperrt={data.kleinunternehmer}
      />
      <OssAnmeldung registrierungen={data.registrierungen} wechsel={data.wechsel} heute={data.heute} gesperrt={data.kleinunternehmer} />
    </>
  );
}

function Stand({ data: { wechsel, heute, schwelle, kleinunternehmer } }: { data: Data }) {
  return (
    <section className="card" aria-labelledby="oss-stand">
      <h2 id="oss-stand">{kleinunternehmer ? "Für Kleinunternehmer nicht unterstützt" : ossGeltung(wechsel, heute)}</h2>
      <p className="small muted" style={{ margin: 0 }}>
        {kleinunternehmer
          ? "Bei der Kleinunternehmerregelung rechnet OpenBuch die Umsatzsteuer anderer EU-Länder nicht. Kläre Verkäufe dorthin mit deiner Steuerberatung."
          : `Zur Schwelle von ${formatEuro(EU_SCHWELLE)} netto zählen ${formatEuro(schwelle.vorjahr.schwelle)} aus ${schwelle.jahr - 1} und ${formatEuro(schwelle.laufend.schwelle)} aus ${schwelle.jahr}: Ware und digitale Leistungen an Privatkunden in allen anderen EU-Ländern zusammen.`}
      </p>
      <p className="small muted" style={{ margin: 0 }}>
        Anmelden, Erklärung abgeben und Adresse der Bundeskasse: <NewTabLink href={OSS_BZST}>One-Stop-Shop beim BZSt</NewTabLink>. OpenBuch bereitet die
        Erklärung vor und übermittelt sie nicht.
      </p>
    </section>
  );
}

function Quartale({ data: { quartale, heute } }: { data: Data }) {
  return (
    <section className="card" aria-labelledby="oss-quartale">
      <h2 id="oss-quartale">Quartale</h2>
      <ScrollTable className="report-table">
        <caption className="visually-hidden">Meldungen je Quartal</caption>
        <thead>
          <tr>
            <th scope="col">Quartal</th>
            <th scope="col" className="num">
              Umsatz netto
            </th>
            <th scope="col" className="num">
              Zu zahlen
            </th>
            <th scope="col">Abgabe und Zahlung bis</th>
            <th scope="col">Stand</th>
          </tr>
        </thead>
        <tbody>
          {quartale.map((q) => (
            <tr key={ossQuartalKey(q)}>
              <th scope="row" style={{ whiteSpace: "nowrap" }}>
                <Link to="/umsatzsteuer/oss/$quartal" params={{ quartal: ossQuartalKey(q) }}>
                  {ossQuartalText(q)}
                </Link>
              </th>
              <td className="num">{formatEuro(q.zeilen.reduce((s, z) => s + z.netto, 0))}</td>
              <td className="num">{formatEuro(q.zahlung.betrag)}</td>
              <td>{formatDate(q.frist)}</td>
              <td>
                <OssStatus stand={q} laeuft={heute <= ossQuartalTage(q).bis} heute={heute} />
              </td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      <p className="small muted" style={{ margin: 0 }}>
        Aufzeichnungen je Umsatz (§ 22 Abs. 1 UStG, zehn Jahre):{" "}
        {[...new Set(quartale.map((q) => q.jahr))].map((jahr, i) => (
          <span key={jahr}>
            {i > 0 && ", "}
            <a href={`/api/oss/aufzeichnungen/${jahr}`} download>
              {jahr} als CSV
            </a>
          </span>
        ))}
      </p>
    </section>
  );
}

function Zahlungen({ zahlungen }: { zahlungen: Data["zahlungen"] }) {
  return (
    <section className="card" aria-labelledby="oss-zahlungen">
      <h2 id="oss-zahlungen">Zahlungen an das BZSt</h2>
      <ScrollTable className="report-table">
        <caption className="visually-hidden">Erklärte und gezahlte Steuer je Jahr der Leistung</caption>
        <thead>
          <tr>
            <th scope="col">Jahr der Leistung</th>
            <th scope="col" className="num">
              Erklärt
            </th>
            <th scope="col" className="num">
              Gezahlt
            </th>
            <th scope="col" className="num">
              Offen
            </th>
          </tr>
        </thead>
        <tbody>
          {zahlungen.map(({ jahr, erklaert, gezahlt }) => (
            <tr key={jahr}>
              <th scope="row" style={{ whiteSpace: "nowrap" }}>
                {jahr}
              </th>
              <td className="num">{formatEuro(erklaert)}</td>
              <td className="num">{formatEuro(gezahlt)}</td>
              <td className="num">{formatEuro(erklaert - gezahlt)}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      <p className="small muted" style={{ margin: 0 }}>
        Die Überweisung ordnest du in der <Link to="/bank">Bank</Link> als Steuerzahlung „Umsatzsteuer anderer EU-Länder (One-Stop-Shop)“ mit dem Jahr der
        Leistung zu.
      </p>
    </section>
  );
}
