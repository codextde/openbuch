import type { PageText, Word } from "@speicherstadt/pdf/text-layer";
import { type CSSProperties, type PointerEvent, useRef, useState } from "react";
import { type Ausschnitt, ausschnitt, wortImRahmen } from "./rahmen.ts";

type Punkt = { x: number; y: number };

/** Darunter (in Pixeln) war es ein Tippen und kein Ziehen */
const TIPPEN_PX = 6;

const anteil = (wert: number, ganzes: number) => Math.min(1, Math.max(0, wert / ganzes));
const prozent = (wert: number) => `${wert * 100}%`;
const lage = ({ links, oben, rechts, unten }: Ausschnitt): CSSProperties => ({
  left: prozent(links),
  top: prozent(oben),
  width: prozent(rechts - links),
  height: prozent(unten - oben),
});

/** Lage im Element selbst, auch wenn die Seite gedreht oder gezoomt ist: Die Ebene hat keine Kinder, die Zeiger annehmen */
function punktVon({ nativeEvent, currentTarget }: PointerEvent<HTMLDivElement>): Punkt {
  return { x: anteil(nativeEvent.offsetX, currentTarget.offsetWidth), y: anteil(nativeEvent.offsetY, currentTarget.offsetHeight) };
}

/**
 * Liegt über einer Seite des Belegs, solange „Rahmen ziehen“ an ist: Der Text im aufgezogenen Rahmen wandert in das gewählte
 * Feld, ein Tippen nimmt das Wort darunter. Danach zeigt der Rahmen, was gelesen wurde. Zwei Finger zoomen weiter.
 */
export function RahmenEbene({
  seite,
  lesen,
  onWort,
}: {
  seite: number;
  lesen: (seite: number) => Promise<PageText>;
  onWort: (wort: Word | null, seite: number) => void;
}) {
  const [rahmen, setRahmen] = useState<Ausschnitt | null>(null);
  const [gelesen, setGelesen] = useState(false);
  const zug = useRef<{ zeiger: number; ab: Punkt; klick: Punkt } | null>(null);

  function beginne(event: PointerEvent<HTMLDivElement>) {
    // Ein zweiter Finger zoomt: Der angefangene Rahmen gilt nicht
    if (!event.isPrimary || event.button !== 0) {
      zug.current = null;
      return setRahmen(null);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    zug.current = { zeiger: event.pointerId, ab: punktVon(event), klick: { x: event.clientX, y: event.clientY } };
    setGelesen(false);
    setRahmen(null);
  }

  const bisher = (event: PointerEvent<HTMLDivElement>): Ausschnitt | null => {
    const start = zug.current;
    if (start?.zeiger !== event.pointerId) return null;
    const getippt = Math.hypot(event.clientX - start.klick.x, event.clientY - start.klick.y) < TIPPEN_PX;
    return ausschnitt(start.ab, getippt ? start.ab : punktVon(event));
  };

  async function beende(event: PointerEvent<HTMLDivElement>) {
    const gezogen = bisher(event);
    zug.current = null;
    if (!gezogen) return;
    const blatt = await lesen(seite);
    const wort = wortImRahmen(blatt, gezogen);
    setRahmen(
      wort && {
        links: wort.x / blatt.width,
        oben: wort.y / blatt.height,
        rechts: (wort.x + wort.width) / blatt.width,
        unten: (wort.y + wort.height) / blatt.height,
      },
    );
    setGelesen(true);
    onWort(wort, seite);
  }

  return (
    <div
      className="rahmen-ebene"
      onPointerDown={beginne}
      onPointerMove={(event) => {
        const gezogen = bisher(event);
        if (gezogen) setRahmen(gezogen);
      }}
      onPointerUp={(event) => void beende(event)}
      onPointerCancel={() => {
        zug.current = null;
        setRahmen(null);
      }}
      // Sonst gälte ein Rahmen nach links oder rechts als Wischen zum nächsten Beleg
      onTouchStart={(event) => event.stopPropagation()}
    >
      {rahmen && <span className={gelesen ? "rahmen-ausschnitt gelesen" : "rahmen-ausschnitt"} style={lage(rahmen)} />}
    </div>
  );
}
