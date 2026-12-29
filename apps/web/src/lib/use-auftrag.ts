import { useEffect, useRef, useState } from "react";
import type { PortalAuftrag } from "./kundenportal.ts";

/**
 * Der Auftrag zur Auswahl des Kunden. Gerechnet wird auf dem Server, damit die Summe dieselbe ist, die er danach annimmt; `stimmt`
 * ist false, solange die gezeigte Summe noch zur vorigen Auswahl gehört.
 */
export function useAuftrag(anfang: PortalAuftrag, rechnen: (auswahl: number[], signal: AbortSignal) => Promise<PortalAuftrag | null>) {
  const [auftrag, setAuftrag] = useState(anfang);
  const [gewaehlt, setGewaehlt] = useState(anfang.auswahl);
  const [fehler, setFehler] = useState(false);
  const abfrage = useRef(rechnen);
  abfrage.current = rechnen;
  const schluessel = [...gewaehlt].sort((a, b) => a - b).join();
  const stimmt = schluessel === auftrag.auswahl.join();
  useEffect(() => {
    if (stimmt) return;
    const abbruch = new AbortController();
    const auswahl = schluessel ? schluessel.split(",").map(Number) : [];
    const spaeter = setTimeout(() => {
      void abfrage.current(auswahl, abbruch.signal).then((neu) => {
        if (abbruch.signal.aborted) return;
        setFehler(neu === null);
        if (neu) setAuftrag(neu);
      });
    }, 150);
    return () => {
      clearTimeout(spaeter);
      abbruch.abort();
    };
  }, [schluessel, stimmt]);
  return { auftrag, gewaehlt, setGewaehlt, stimmt, fehler };
}
