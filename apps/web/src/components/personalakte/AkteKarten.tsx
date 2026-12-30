import type { ReactNode } from "react";
import { formatDateTime } from "../../lib/format.ts";
import { TrimmedList } from "../TrimmedList.tsx";
import { type Stand, titelVon } from "./akte.ts";

/** Karte mit einer Liste, die sich nach ihrer Länge kürzt */
function Liste<T>({
  id,
  titel,
  text,
  items,
  noun,
  zeile,
}: {
  id: string;
  titel: string;
  text: string;
  items: readonly T[];
  noun: string;
  zeile: (item: T) => ReactNode;
}) {
  return (
    <section className="card stack" aria-labelledby={id}>
      <h2 id={id} style={{ margin: 0 }}>
        {titel}
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        {text}
      </p>
      <div>
        <TrimmedList items={items} noun={noun} title={titel} renderItem={zeile} />
      </div>
    </section>
  );
}

/** Aufbewahrung vorbei: ein Vorschlag, gelöscht wird erst aus dem Papierkorb */
export function AbgelaufenKarte({ stand, darf, onPapierkorb }: { stand: Stand; darf: boolean; onPapierkorb: (ids: string[]) => void }) {
  if (stand.abgelaufen.length === 0) return null;
  return (
    <Liste
      id="abgelaufen-heading"
      titel="Aufbewahrung vorbei"
      text="Diese Dokumente brauchst du nicht mehr. Personenbezogene Daten ohne Zweck sind zu löschen (Art. 17 DSGVO). OpenBuch löscht nichts von selbst."
      items={stand.abgelaufen}
      noun="Dokumente"
      zeile={(d) => (
        <div key={d.schluessel} className="akte-zeile">
          <div>
            <strong>
              {titelVon(d)}, {d.name}
            </strong>
            <p className="small muted">{d.frist.grund}</p>
          </div>
          {darf && (
            <button type="button" className="btn btn-sm" onClick={() => onPapierkorb([d.id!])}>
              In den Papierkorb<span className="visually-hidden">: {titelVon(d)}</span>
            </button>
          )}
        </div>
      )}
    />
  );
}

/** Wer zuletzt in die Akte der Person gesehen hat */
export function ZugriffeKarte({ stand }: { stand: Stand }) {
  if (stand.zugriffe.length === 0) return null;
  return (
    <Liste
      id="zugriffe-heading"
      titel="Zugriffe auf diese Akte"
      text="Die letzten 50. Jeder Blick und jeder Download steht auch im Änderungsprotokoll."
      items={stand.zugriffe}
      noun="Zugriffe"
      zeile={(z) => (
        <div key={z.id} className="akte-zeile small">
          <span>
            {z.gegenstand} {z.art}
          </span>
          <span className="muted">
            {z.wer ?? "Unbekannt"}, {formatDateTime(z.am)}
          </span>
        </div>
      )}
    />
  );
}
