import { type PointerEvent, useEffect, useRef, useState } from "react";

export type Wischziel = "zuordnen" | "ablehnen";

/** Ab diesem Weg gilt das Loslassen als Entscheidung, wie beim Wegziehen eines Blatts (lib/use-swipe-to-close.ts) */
const WEIT_GENUG = 80;
/** Näher am Rand beginnt am iPhone das Zurückblättern */
const RAND = 24;
/** So lange steht „Rückgängig“ da; erst danach bucht oder merkt sich OpenBuch etwas */
export const BEDENKZEIT_MS = 5000;

/** Nach rechts zuordnen, nach links ablehnen; schräg nach unten rollt jemand nur die Seite */
export function wischziel(quer: number, hoch: number): Wischziel | null {
  if (Math.abs(quer) < WEIT_GENUG || Math.abs(quer) < 2 * Math.abs(hoch)) return null;
  return quer > 0 ? "zuordnen" : "ablehnen";
}

/** Wischen mit dem Finger; Maus und Stift behalten die Knöpfe. `versatz` folgt dem Finger, `ziel` ist, was beim Loslassen geschieht */
export function useWischen(gesperrt: boolean, onWisch: (ziel: Wischziel) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const [weg, setWeg] = useState({ quer: 0, hoch: 0 });
  const zurueck = () => {
    start.current = null;
    setWeg({ quer: 0, hoch: 0 });
  };
  const gewischt = (event: PointerEvent) => ({ quer: event.clientX - (start.current?.x ?? event.clientX), hoch: event.clientY - (start.current?.y ?? 0) });
  return {
    versatz: weg.quer,
    ziel: wischziel(weg.quer, weg.hoch),
    griffe: {
      onPointerDown(event: PointerEvent) {
        if (gesperrt || event.pointerType !== "touch" || !event.isPrimary || event.clientX < RAND) return;
        start.current = { x: event.clientX, y: event.clientY };
      },
      onPointerMove(event: PointerEvent) {
        if (start.current && event.isPrimary) setWeg(gewischt(event));
      },
      onPointerUp(event: PointerEvent) {
        if (!start.current || !event.isPrimary) return;
        const { quer, hoch } = gewischt(event);
        const ziel = wischziel(quer, hoch);
        zurueck();
        if (ziel && !gesperrt) onWisch(ziel);
      },
      onPointerCancel: zurueck,
    },
  };
}

/**
 * Merkt vor, was gewischt wurde, und führt es erst nach der Bedenkzeit aus: Ein Versehen hinterlässt so keine Buchung samt Storno.
 * Ändert sich `stand` (Betrag, Auswahl) oder läuft schon eine Aktion, verfällt es; ebenso, wenn jemand den Umsatz verlässt.
 */
export function useBedenkzeit(stand: string, laeuft: boolean, ausfuehren: (ziel: Wischziel) => void) {
  const [vorgemerkt, setVorgemerkt] = useState<Wischziel | null>(null);
  const aktuell = useRef(ausfuehren);
  useEffect(() => {
    aktuell.current = ausfuehren;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: verfällt bei jeder Änderung, gelesen wird sie nicht
  useEffect(() => setVorgemerkt(null), [stand, laeuft]);
  useEffect(() => {
    if (!vorgemerkt) return;
    const uhr = setTimeout(() => {
      setVorgemerkt(null);
      aktuell.current(vorgemerkt);
    }, BEDENKZEIT_MS);
    return () => clearTimeout(uhr);
  }, [vorgemerkt]);
  return [vorgemerkt, setVorgemerkt] as const;
}
