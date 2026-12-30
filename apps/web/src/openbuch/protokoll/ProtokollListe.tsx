import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { formatDateTime } from "../../lib/format.ts";
import type { getProtokoll } from "../../server/functions/protokoll.ts";
import { AKTIONEN } from "./begriffe.ts";

type Zeile = Awaited<ReturnType<typeof getProtokoll>>["zeilen"][number];

/** Einträge des Änderungsprotokolls, neueste zuerst; der Vergleich steht im Dialog */
export function ProtokollListe({ zeilen, weiter, datensatz }: { zeilen: Zeile[]; weiter: number | null; datensatz: string | undefined }) {
  const [offen, setOffen] = useState<Zeile | null>(null);
  return (
    <section className="card" aria-label="Änderungen">
      {datensatz && (
        <p className="small muted" style={{ margin: 0 }}>
          Nur ein Datensatz und was auf ihn verweist.{" "}
          <Link to="/einstellungen/protokoll" search={{}}>
            Alle Einträge zeigen
          </Link>
        </p>
      )}
      {zeilen.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Kein Eintrag passt.{" "}
          <Link to="/einstellungen/protokoll" search={{}}>
            Filter zurücksetzen
          </Link>
        </p>
      ) : (
        <table className="report-table stack-table protokoll-tabelle">
          <thead>
            <tr>
              <th scope="col">Zeitpunkt</th>
              <th scope="col">Person</th>
              <th scope="col">Eintrag</th>
              <th scope="col">Geändert</th>
              <th scope="col">
                <span className="visually-hidden">Vergleich</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {zeilen.map((zeile) => (
              <tr key={zeile.nr}>
                <td data-label="Zeitpunkt" className="small muted">
                  {formatDateTime(zeile.am)}
                </td>
                <td data-label="Person">{zeile.person}</td>
                <td data-label="Eintrag">
                  {zeile.was} {AKTIONEN[zeile.aktion]}
                  {zeile.bezeichnung && <div className="small muted">{zeile.ziel ? <Link {...zeile.ziel}>{zeile.bezeichnung}</Link> : zeile.bezeichnung}</div>}
                </td>
                <td data-label="Geändert" className="small muted">
                  {feldliste(zeile)}
                </td>
                <td>
                  <button type="button" className="btn btn-sm" onClick={() => setOffen(zeile)} aria-label={`Vergleich zu Eintrag ${zeile.nr}`}>
                    Vergleich
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {weiter !== null && (
        <div className="actions">
          <Link from="/einstellungen/protokoll" to="/einstellungen/protokoll" search={(alt) => ({ ...alt, vor: weiter })} className="btn">
            Ältere Einträge
          </Link>
        </div>
      )}
      <Vergleich zeile={offen} onClose={() => setOffen(null)} />
    </section>
  );
}

/** Beim Ändern die Namen der Felder; Anlegen und Löschen nennt schon der Eintrag */
function feldliste({ aktion, felder }: Zeile): string {
  if (aktion !== "UPDATE") return "";
  const namen = felder.slice(0, 3).map(({ feld }) => feld);
  return felder.length > namen.length ? `${namen.join(", ")} und ${felder.length - namen.length} weitere` : namen.join(", ");
}

function Vergleich({ zeile, onClose }: { zeile: Zeile | null; onClose: () => void }) {
  if (!zeile) return null;
  const { aktion, felder } = zeile;
  return (
    <FormDialog open title={`${zeile.was} ${AKTIONEN[aktion]}`} onClose={onClose}>
      <form method="dialog" noValidate>
        <p className="small muted" style={{ marginBottom: 0 }}>
          {[zeile.bezeichnung, zeile.person, formatDateTime(zeile.am), `Nr. ${zeile.nr}`].filter(Boolean).join(" · ")}
        </p>
        <table className="report-table stack-table protokoll-vergleich">
          <thead>
            <tr>
              <th scope="col">Feld</th>
              {aktion !== "INSERT" && <th scope="col">Vorher</th>}
              {aktion !== "DELETE" && <th scope="col">Nachher</th>}
            </tr>
          </thead>
          <tbody>
            {felder.map(({ feld, alt, neu }) => (
              <tr key={feld}>
                <th scope="row">{feld}</th>
                {aktion !== "INSERT" && <td data-label="Vorher">{alt || "–"}</td>}
                {aktion !== "DELETE" && <td data-label="Nachher">{neu || "–"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="actions">
          {zeile.datensatz && (
            <Link to="/einstellungen/protokoll" search={{ datensatz: zeile.datensatz }} className="btn" onClick={onClose}>
              Alles zu diesem Datensatz
            </Link>
          )}
          <button type="submit" className="btn btn-primary">
            Schließen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
