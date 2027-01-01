import { Link } from "@tanstack/react-router";
import { Status } from "../../components/Status.tsx";
import type { DatevMonate } from "../../server/modules/kanzleiversand/index.ts";
import { MONATSSTAND } from "./begriffe.ts";

type Zeile = DatevMonate["monate"][number];

const vonAllen = (alle: number, offen: number) => (alle === 0 ? "–" : `${(alle - offen).toLocaleString("de-DE")} von ${alle.toLocaleString("de-DE")}`);

/** Zwölf Monate mit dem, was DATEV hat; der Name öffnet das Protokoll darunter */
export function Monatsliste({
  uebersicht: { umgebung, dienst, monate, entzogen },
  jahr,
  offen,
  onSenden,
}: {
  uebersicht: DatevMonate;
  jahr: number;
  offen: string | undefined;
  onSenden: ((zeile: Zeile) => void) | null;
}) {
  const laeuft = monate.some((m) => m.stand === "laeuft");
  const sendbar = (m: Zeile) => m.buchungenOffen > 0 || m.belegeOffen > m.belegeFehler;
  return (
    <table className="report-table stack-table" aria-label={`Monate ${jahr}`}>
      <thead>
        <tr>
          <th scope="col">Monat</th>
          {dienst === "buchungen" && <th scope="col">Buchungen bei DATEV</th>}
          <th scope="col">Belege bei DATEV</th>
          <th scope="col">Stand</th>
          {onSenden && (
            <th scope="col">
              <span className="visually-hidden">Aktion</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {monate.map((m) => {
          const { text, ...look } = MONATSSTAND[m.stand];
          return (
            <tr key={m.monat}>
              <th scope="row" data-label="Monat">
                <Link
                  to="/exporte/datev"
                  search={{ jahr, ...(umgebung === "sandbox" ? { umgebung } : {}), ...(offen === m.zeitraum ? {} : { monat: m.zeitraum }) }}
                  aria-expanded={offen === m.zeitraum}
                  resetScroll={false}
                >
                  {m.titel}
                </Link>
              </th>
              {dienst === "buchungen" && <td data-label="Buchungen bei DATEV">{vonAllen(m.buchungen, m.buchungenOffen)}</td>}
              <td data-label="Belege bei DATEV">{vonAllen(m.belege, m.belegeOffen)}</td>
              <td data-label="Stand">
                <Status {...look}>{text}</Status>
              </td>
              {onSenden && (
                <td>
                  {sendbar(m) && m.stand !== "laeuft" && m.stand !== "ungewiss" && (
                    <button type="button" className="btn btn-sm" disabled={laeuft || entzogen} aria-label={`${m.titel} senden`} onClick={() => onSenden(m)}>
                      Senden
                    </button>
                  )}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
