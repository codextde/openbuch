import { formatEuro, landName, type OssBerichtigung, ossQuartalKey, ossQuartalText } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate } from "../../lib/format.ts";
import type { OssDeutscheSteuer } from "../../server/modules/rechnungen/index.ts";
import { ScrollTable } from "../ScrollTable.tsx";

/** Festgeschriebene Rechnungen an Privatkunden, die nach dem Wechsel noch ohne die Steuer des Ziellands stehen */
export function OssDeutscheSteuerListe({ rechnungen }: { rechnungen: readonly OssDeutscheSteuer[] }) {
  if (rechnungen.length === 0) return null;
  const neuSchreiben = rechnungen.some((r) => r.ohneErsatz !== null);
  return (
    <section className="card" aria-labelledby="oss-ersetzen">
      <h2 id="oss-ersetzen">{rechnungen.length === 1 ? "Eine Rechnung ist zu ersetzen" : `${rechnungen.length} Rechnungen sind zu ersetzen`}</h2>
      <p style={{ margin: 0 }}>
        Am Tag der Leistung galt schon die Steuer des Ziellands. Öffne die Rechnung, storniere sie und wähle danach <strong>Ersatzrechnung erstellen</strong>.
        Der Leistungstag bleibt, bei Umsatzsteuer wählst du „Ware“ oder „Digitale Leistung mit Steuer des Ziellands“. Das Storno nimmt die deutsche Umsatzsteuer
        in der Voranmeldung zurück, die neue Rechnung steht in der Erklärung.
      </p>
      <ScrollTable className="report-table">
        <caption className="visually-hidden">Rechnungen ohne die Steuer des Ziellands</caption>
        <thead>
          <tr>
            <th scope="col">Rechnung</th>
            <th scope="col">Kunde</th>
            <th scope="col">Leistung</th>
            <th scope="col">Steuer</th>
            <th scope="col" className="num">
              Netto
            </th>
          </tr>
        </thead>
        <tbody>
          {rechnungen.map((r) => (
            <tr key={r.id}>
              <th scope="row">
                <Link to="/rechnungen/$id" params={{ id: r.id }}>
                  {r.nummer}
                </Link>
              </th>
              <td>
                {r.kunde}, {landName(r.land)}
              </td>
              <td>{formatDate(r.leistungstag)}</td>
              <td>
                {r.deutscheSteuer ? "deutsche" : "keine"}
                {r.ohneErsatz && ", neu schreiben"}
              </td>
              <td className="num">{formatEuro(r.netto)}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      {neuSchreiben && (
        <p className="small muted" style={{ margin: 0 }}>
          Abschlags- und Schlussrechnungen und Rechnungen mit Korrektur haben keine Ersatzrechnung: Storniere sie und schreibe eine neue mit demselben
          Leistungstag.
        </p>
      )}
    </section>
  );
}

/** Berichtigungen nach dem Ende der Teilnahme: Eine Erklärung dafür gibt es nicht mehr */
export function OssDirektListe({ berichtigungen }: { berichtigungen: readonly OssBerichtigung[] }) {
  if (berichtigungen.length === 0) return null;
  return (
    <section className="card" aria-labelledby="oss-direkt">
      <h2 id="oss-direkt">Direkt im Land berichtigen</h2>
      <p style={{ margin: 0 }}>
        Deine Teilnahme ist beendet und das letzte Quartal abgegeben. Was sich danach an erklärten Quartalen ändert, erklärst du der Finanzverwaltung des Landes
        selbst, nicht mehr dem BZSt.
      </p>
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
              <th scope="row">
                <Link to="/umsatzsteuer/oss/$quartal" params={{ quartal: ossQuartalKey(b) }}>
                  {ossQuartalText(b)}
                </Link>
              </th>
              <td>{landName(b.land)}</td>
              <td className="num">{formatEuro(b.bisher)}</td>
              <td className="num">{formatEuro(b.berichtigt)}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
    </section>
  );
}
