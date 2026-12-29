import { datumText } from "@haben/core";
import type { getSvMeldeportal } from "../../server/functions/sv-meldungen.ts";
import { Status } from "../Status.tsx";

type Daten = Awaited<ReturnType<typeof getSvMeldeportal>>;
type Aufgabe = Daten["aufgaben"][number];

/** Kennung einer Karte als Sprungziel */
export const sprungziel = (gegenstand: string) => `m-${gegenstand.replaceAll(":", "-")}`;

function Stand({ a, heute }: { a: Aufgabe; heute: string }) {
  if (a.verzicht) return <Status tone="neutral">Nicht nötig</Status>;
  // Beim Beitragsnachweis steckt ein Unterschied im nächsten Monat, bei einer Meldung ist sie zu berichtigen
  if (a.geaendert && !a.gegenstand.startsWith("beitragsnachweis:")) return <Status tone="danger">Geändert seit Abgabe</Status>;
  if (a.abgegeben) return <Status tone="ok">Erledigt</Status>;
  if (a.frist && a.frist < heute) return <Status tone="danger">Überfällig</Status>;
  return <Status tone="warn">Offen</Status>;
}

/** Alles, was in dem Monat zu melden oder zu prüfen ist, nach Frist geordnet */
export function Aufgaben({ data }: { data: Daten }) {
  if (data.aufgaben.length === 0) return null;
  const offen = data.aufgaben.filter((a) => !a.abgegeben && !a.verzicht).length;
  return (
    <section className="card stack" aria-labelledby="aufgaben-heading">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
        <h2 id="aufgaben-heading" style={{ margin: 0 }}>
          Aufgaben im {data.name}
        </h2>
        <span className="small muted">{offen === 0 ? "alles erledigt" : offen === 1 ? "eine offen" : `${offen} offen`}</span>
      </div>
      <ul className="lohn-verlauf">
        {data.aufgaben.map((a) => (
          <li key={a.gegenstand}>
            <div>
              <a href={`#${sprungziel(a.gegenstand)}`}>{a.titel}</a>
              {a.frist && <p className="small muted">bis {datumText(a.frist)}</p>}
            </div>
            <Stand a={a} heute={data.heute} />
          </li>
        ))}
      </ul>
    </section>
  );
}
