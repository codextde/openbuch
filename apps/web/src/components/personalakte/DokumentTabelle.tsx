import { AKTE_ARTEN, akteZeitText } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { grenzeText } from "../ListenFilter.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../MoreActionsMenu.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { AlleWaehlen } from "../ServiceEntryList.tsx";
import { type Dokument, fristText, type Stand, titelVon, zipAuswahl } from "./akte.ts";

export interface DokumentAktionen {
  aendern: (d: Dokument) => void;
  papierkorb: (ids: string[]) => void;
  wiederherstellen: (d: Dokument) => void;
  loeschen: (d: Dokument) => void;
}

function punkte(d: Dokument, darf: boolean, a: DokumentAktionen): ActionMenuItem[] {
  const laden: ActionMenuItem = { key: "laden", label: "Herunterladen", icon: "download", href: `${d.adresse}?download` };
  if (!darf || d.id === null) return [laden];
  if (d.papierkorbAt) {
    return [
      laden,
      { key: "zurueck", label: "Wiederherstellen", icon: "rotate", onSelect: () => a.wiederherstellen(d) },
      { key: "loeschen", label: "Endgültig löschen …", icon: "trash", danger: true, trenner: true, onSelect: () => a.loeschen(d) },
    ];
  }
  return [
    laden,
    { key: "aendern", label: "Ändern …", icon: "pencil", onSelect: () => a.aendern(d) },
    { key: "weg", label: "In den Papierkorb", icon: "trash", danger: true, trenner: true, onSelect: () => a.papierkorb([d.id!]) },
  ];
}

function Zeile({ d, gewaehlt, waehlen, darf, aktionen }: { d: Dokument; gewaehlt: boolean; waehlen: () => void; darf: boolean; aktionen: DokumentAktionen }) {
  const titel = `${titelVon(d)}, ${d.name}`;
  const zusatz = [d.bezeichnung, d.stand, d.id === null ? "aus OpenBuch" : ""].filter(Boolean).join(" · ");
  return (
    <tr>
      <td className="akte-wahl">
        <input type="checkbox" aria-label={`${titel} wählen`} checked={gewaehlt} onChange={waehlen} />
      </td>
      <th scope="row" data-label="Dokument">
        <NewTabLink href={d.adresse}>{AKTE_ARTEN[d.art].label}</NewTabLink>
        {zusatz && <span className="small muted akte-zusatz">{zusatz}</span>}
      </th>
      <td data-label="Person">
        <Link to="/lohn/personalakte" search={{ person: d.employeeId }}>
          {d.name}
        </Link>
      </td>
      <td data-label="Zeit">{akteZeitText(d.zeit)}</td>
      <td data-label="Aufbewahren">{fristText(d)}</td>
      <td className="akte-menue">
        <MoreActionsMenu ghost schwebend label={`Aktionen: ${titel}`} items={punkte(d, darf, aktionen)} />
      </td>
    </tr>
  );
}

/** Dokumente mit Auswahl; die Auswahl geht als ZIP hinaus oder in den Papierkorb */
export function DokumentTabelle({ stand, papierkorb, darf, aktionen }: { stand: Stand; papierkorb: boolean; darf: boolean; aktionen: DokumentAktionen }) {
  const [wahl, setWahl] = useState<ReadonlySet<string>>(new Set());
  const gewaehlt = stand.dokumente.filter((d) => wahl.has(d.schluessel));
  const eigene = gewaehlt.flatMap((d) => (d.id ? [d.id] : []));
  const zip = zipAuswahl(gewaehlt.map((d) => d.schluessel));
  const umschalten = (key: string) => setWahl((alt) => new Set(alt.has(key) ? [...alt].filter((k) => k !== key) : [...alt, key]));
  return (
    <section className="card stack" aria-labelledby="dokumente-heading">
      <h2 id="dokumente-heading" style={{ margin: 0 }}>
        {papierkorb ? "Papierkorb" : "Dokumente"}
      </h2>
      {stand.dokumente.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          {papierkorb ? "Der Papierkorb ist leer." : "Dazu gibt es keine Dokumente."}
        </p>
      ) : (
        <>
          {!papierkorb && (
            <div className="akte-auswahl">
              <AlleWaehlen
                gewaehlt={gewaehlt.length}
                gesamt={stand.dokumente.length}
                onChange={(ja) => setWahl(new Set(ja ? stand.dokumente.map((d) => d.schluessel) : []))}
                was={["Dokument", "Dokumente", "Dokumenten"]}
              />
              {gewaehlt.length > 0 && (
                <div className="actions">
                  {zip ? (
                    <a className="btn btn-sm" href={zip} download>
                      Auswahl als ZIP
                    </a>
                  ) : (
                    <span className="small muted">Als ZIP gehen 150 auf einmal; nimm dafür den Filter</span>
                  )}
                  {darf && eigene.length > 0 && (
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => aktionen.papierkorb(eigene)}>
                      In den Papierkorb ({eigene.length})
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <table className="report-table stack-table akte-tabelle">
            <thead>
              <tr>
                <th scope="col">
                  <span className="visually-hidden">Auswahl</span>
                </th>
                <th scope="col">Dokument</th>
                <th scope="col">Person</th>
                <th scope="col">Zeit</th>
                <th scope="col">Aufbewahren</th>
                <th scope="col">
                  <span className="visually-hidden">Aktionen</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {stand.dokumente.map((d) => (
                <Zeile key={d.schluessel} d={d} gewaehlt={wahl.has(d.schluessel)} waehlen={() => umschalten(d.schluessel)} darf={darf} aktionen={aktionen} />
              ))}
            </tbody>
          </table>
          {stand.anzahl > stand.dokumente.length && (
            <p className="small muted" style={{ margin: 0 }}>
              {grenzeText(stand.dokumente.length, stand.anzahl, ["Dokument", "Dokumente", "Dokumenten"])}
            </p>
          )}
          <p className="small muted" style={{ margin: 0 }}>
            „Noch offen“ heißt: Die Person ist noch beschäftigt, oder die Betriebsprüfung für diese Zeit steht aus. Die letzte Prüfung trägst du unter{" "}
            <Link to="/einstellungen" search={{ bereich: "lohn" }}>
              Einstellungen › Lohn
            </Link>{" "}
            ein.
          </p>
        </>
      )}
    </section>
  );
}
