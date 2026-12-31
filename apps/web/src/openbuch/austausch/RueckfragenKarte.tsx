import { useRouteContext } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { askFn, getRueckfragenZu } from "../../server/functions/austausch.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { Faden, Textformular } from "./Faden.tsx";

type Bezug = Parameters<typeof getRueckfragenZu>[0]["data"];

/**
 * Rückfragen zu einem Beleg, Umsatz oder einer Rechnung, an deren Ende. Lädt selbst, damit die Seiten ihre Daten nicht
 * kennen müssen. Ohne Fragen steht nur der Knopf da; ohne das Recht nichts.
 */
export function RueckfragenKarte(props: { bezug: Bezug; className?: string }) {
  return useRecht("austausch") ? <Karte key={`${props.bezug.art}-${props.bezug.id}`} {...props} /> : null;
}

function Karte({ bezug: { art, id }, className = "card" }: { bezug: Bezug; className?: string }) {
  const { mitKanzlei } = useRouteContext({ from: "/_app" });
  const laden = useServerFn(getRueckfragenZu);
  const fragen = useServerFn(askFn);
  const [daten, setDaten] = useState<Awaited<ReturnType<typeof getRueckfragenZu>> | null>(null);
  const [offen, setOffen] = useState(false);
  const neuLaden = useCallback(() => laden({ data: { art, id } }).then(setDaten), [laden, art, id]);
  useEffect(() => {
    // Ohne Antwort fehlt die Karte; sie ist nie Voraussetzung für die Seite
    neuLaden().catch(() => setDaten(null));
  }, [neuLaden]);
  // Ohne Zugang einer Steuerberatung liest niemand die Frage; gestellte bleiben sichtbar
  if (!daten || (daten.seite === "firma" && !mitKanzlei && daten.fragen.length === 0)) return null;
  const ziel = daten.seite === "firma" ? "die Steuerberatung" : "den Mandanten";
  return (
    <section className={className} aria-label="Rückfragen">
      <div className="rueckfrage-kopf">
        <h2 className="rueckfrage-titel">Rückfragen</h2>
        {!offen && (
          <button type="button" className="btn btn-sm" onClick={() => setOffen(true)}>
            Frage an {ziel}
          </button>
        )}
      </div>
      {offen && (
        <Textformular
          label={`Frage an ${ziel}`}
          knopf="Frage stellen"
          onAbbrechen={() => setOffen(false)}
          senden={async (text) => {
            await fragen({ data: { bezug: { art, id }, text } });
            await neuLaden();
            setOffen(false);
          }}
        />
      )}
      {daten.fragen.map((frage) => (
        <Faden key={frage.id} frage={frage} seite={daten.seite} onChange={neuLaden} />
      ))}
    </section>
  );
}
