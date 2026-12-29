import { type PointerEvent, useEffect, useRef } from "react";
import type { PortalUnterschrift } from "../../lib/kundenportal.ts";

type Punkt = [number, number];

/** Punkte, die näher beieinander liegen, ändern den Strich nicht sichtbar */
const MIN_ABSTAND = 2;
/** Grenzen wie in der Prüfung auf dem Server (kundenportal/eingaben.ts) */
const MAX_PUNKTE = 7500;
const MAX_JE_STRICH = 2000;

const pfad = (strich: Punkt[]) =>
  strich.length === 1 ? `M${strich[0]![0]} ${strich[0]![1]}h0.1` : strich.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join("");

const mitPunkt = (u: PortalUnterschrift, neu: Punkt): PortalUnterschrift => {
  const letzter = u.striche.at(-1)!;
  const [x, y] = letzter.at(-1)!;
  const anzahl = u.striche.reduce((n, s) => n + s.length, 0);
  if (Math.hypot(neu[0] - x, neu[1] - y) < MIN_ABSTAND || anzahl >= MAX_PUNKTE || letzter.length >= MAX_JE_STRICH) return u;
  return { ...u, striche: [...u.striche.slice(0, -1), [...letzter, neu]] };
};

/**
 * Feld zum Unterschreiben mit Finger, Stift oder Maus. Die Striche bleiben Linienzüge und kommen so scharf ins PDF. Es behält die
 * Maße des ersten Strichs, damit Drehen des Telefons die Unterschrift nicht verzerrt.
 */
export function Unterschriftsfeld({
  label,
  hinweis,
  leeren,
  wert,
  onChange,
  fehler,
}: {
  label: string;
  hinweis: string;
  leeren: string;
  wert: PortalUnterschrift | null;
  onChange: (unterschrift: PortalUnterschrift | null) => void;
  fehler?: string | undefined;
}) {
  // Zwischen zwei Bildern kommen mehrere Punkte an; der Ref kennt auch die, die noch nicht gezeichnet sind
  const stand = useRef(wert);
  useEffect(() => {
    stand.current = wert;
  }, [wert]);
  const zeichnet = useRef<number | null>(null);

  const setzen = (neu: PortalUnterschrift | null) => {
    stand.current = neu;
    onChange(neu);
  };
  const punkt = (event: PointerEvent<SVGSVGElement>, { breite, hoehe }: Pick<PortalUnterschrift, "breite" | "hoehe">): Punkt => {
    const rahmen = event.currentTarget.getBoundingClientRect();
    const rund = (anteil: number, max: number) => Math.min(Math.max(Math.round(anteil * max * 10) / 10, 0), max);
    return [rund((event.clientX - rahmen.left) / rahmen.width, breite), rund((event.clientY - rahmen.top) / rahmen.height, hoehe)];
  };

  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || zeichnet.current !== null) return;
    event.preventDefault();
    const rahmen = event.currentTarget.getBoundingClientRect();
    const bisher = stand.current ?? { breite: Math.round(rahmen.width), hoehe: Math.round(rahmen.height), striche: [] };
    zeichnet.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    setzen({ ...bisher, striche: [...bisher.striche, [punkt(event, bisher)]] });
  };
  const weiter = (event: PointerEvent<SVGSVGElement>) => {
    const bisher = stand.current;
    if (event.pointerId !== zeichnet.current || !bisher) return;
    const neu = mitPunkt(bisher, punkt(event, bisher));
    if (neu !== bisher) setzen(neu);
  };
  const ende = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerId === zeichnet.current) zeichnet.current = null;
  };

  return (
    <div className="unterschrift">
      <div className="unterschrift-kopf">
        <span>{label}</span>
        {wert && (
          <button type="button" className="link-button" onClick={() => setzen(null)}>
            {leeren}
          </button>
        )}
      </div>
      <div className="unterschrift-feld" data-fehler={fehler ? "" : undefined}>
        <svg
          role="img"
          aria-label={wert ? label : hinweis}
          viewBox={wert ? `0 0 ${wert.breite} ${wert.hoehe}` : undefined}
          preserveAspectRatio="none"
          onPointerDown={start}
          onPointerMove={weiter}
          onPointerUp={ende}
          onPointerCancel={ende}
        >
          {wert?.striche.map((strich, i) => (
            <path key={i} d={pfad(strich)} />
          ))}
        </svg>
        {!wert && <span aria-hidden="true">{hinweis}</span>}
      </div>
      {fehler && (
        <span className="field-error" role="alert">
          {fehler}
        </span>
      )}
    </div>
  );
}
