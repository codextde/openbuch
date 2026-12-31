import { useEffect, useMemo, useRef, useState } from "react";
import { amEnde, type Balkenbild, FLICKER_VORGABE, type Flickermass, flickermassAus, flickertakte, verstellt } from "./flicker-takte.ts";

const SCHLUESSEL = "openbuch-flickergrafik";
/** Punkte der Zeichenfläche; die Anzeige rechnet sie auf die gewählte Breite um. Verhältnis 57,5 mm zu 25 mm, darüber die Marken (C.3) */
const FLAECHE = { breite: 600, hoehe: 310 };
const BALKEN = { breite: 72, abstand: 42, rand: 36, oben: 58, unten: 18 };

/** Schwarzer Grund, fünf Balken und zwei weiße Marken über den äußeren: Daran legt man den TAN-Generator an */
function zeichne(flaeche: HTMLCanvasElement, bild: Balkenbild): void {
  const stift = flaeche.getContext("2d");
  if (!stift) return;
  stift.fillStyle = "#000";
  stift.fillRect(0, 0, FLAECHE.breite, FLAECHE.hoehe);
  stift.fillStyle = "#fff";
  bild.forEach((hell, i) => {
    const links = BALKEN.rand + i * (BALKEN.breite + BALKEN.abstand);
    if (hell) stift.fillRect(links, BALKEN.oben, BALKEN.breite, FLAECHE.hoehe - BALKEN.oben - BALKEN.unten);
    if (i > 0 && i < bild.length - 1) return;
    stift.beginPath();
    stift.moveTo(links + BALKEN.breite / 2 - 18, 14);
    stift.lineTo(links + BALKEN.breite / 2 + 18, 14);
    stift.lineTo(links + BALKEN.breite / 2, 44);
    stift.fill();
  });
}

/** Tempo und Breite, je Gerät gemerkt: Sie hängen am Bildschirm und am TAN-Generator */
function useFlickermass(): [Flickermass, (mass: Flickermass) => void] {
  const [mass, setMass] = useState(FLICKER_VORGABE);
  // Erst nach dem Laden: Der Server kennt die Wahl nicht
  useEffect(() => {
    try {
      setMass(flickermassAus(localStorage.getItem(SCHLUESSEL)));
    } catch {
      // Speicher gesperrt: Die Wahl gilt nur für diese Freigabe
    }
  }, []);
  return [
    mass,
    (neu) => {
      setMass(neu);
      try {
        localStorage.setItem(SCHLUESSEL, JSON.stringify(neu));
      } catch {
        // wie oben
      }
    },
  ];
}

/** Zeigt ein Bild nach dem anderen; kommt der Browser nicht nach, wird es langsamer, ausgelassen wird keins */
function useAblauf(code: string, tempo: number, laeuft: boolean) {
  const flaeche = useRef<HTMLCanvasElement>(null);
  const stelle = useRef(0);
  const takte = useMemo(() => flickertakte(code), [code]);
  useEffect(() => {
    const zeige = () => flaeche.current && zeichne(flaeche.current, takte[stelle.current % takte.length]!);
    zeige();
    if (!laeuft) return;
    // let: Zeitpunkt des letzten Wechsels und die Kennung des nächsten Bilds
    let zuletzt = performance.now();
    // let: siehe oben
    let naechstes = requestAnimationFrame(function weiter(jetzt) {
      if (jetzt - zuletzt >= 500 / tempo) {
        zuletzt = jetzt;
        stelle.current = (stelle.current + 1) % takte.length;
        zeige();
      }
      naechstes = requestAnimationFrame(weiter);
    });
    return () => cancelAnimationFrame(naechstes);
  }, [takte, tempo, laeuft]);
  return flaeche;
}

/**
 * Flickergrafik für chipTAN optisch, wenn die Bank eine schickt. Wer im System weniger Bewegung eingestellt hat, startet sie selbst; ohne
 * Grafik geht chipTAN immer auch mit den Zahlen aus dem Text der Bank.
 */
export function Flickergrafik({ code }: { code: string }) {
  const [mass, setMass] = useFlickermass();
  const [laeuft, setLaeuft] = useState(false);
  useEffect(() => setLaeuft(!window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  const flaeche = useAblauf(code, mass.tempo, laeuft);
  const knopf = (text: string, feld: keyof Flickermass, richtung: 1 | -1) => (
    <button type="button" className="btn btn-sm" disabled={amEnde(mass, feld, richtung)} onClick={() => setMass(verstellt(mass, feld, richtung))}>
      {text}
    </button>
  );
  return (
    <div className="stack" style={{ gap: "var(--space-2)" }}>
      <canvas
        ref={flaeche}
        width={FLAECHE.breite}
        height={FLAECHE.hoehe}
        role="img"
        aria-label="Flickergrafik für den TAN-Generator"
        style={{ width: mass.breite, maxWidth: "100%", height: "auto", display: "block" }}
      />
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
        <button type="button" className="btn btn-sm" onClick={() => setLaeuft(!laeuft)}>
          {laeuft ? "Anhalten" : "Starten"}
        </button>
        {knopf("Langsamer", "tempo", -1)}
        {knopf("Schneller", "tempo", 1)}
        {knopf("Schmaler", "breite", -1)}
        {knopf("Breiter", "breite", 1)}
      </div>
      <p className="muted" style={{ margin: 0 }}>
        Die Grafik flackert schnell. Halte den TAN-Generator an die beiden Marken und stelle die Breite passend ein. Liest er nichts, hilft oft ein langsameres
        Tempo oder ein hellerer Bildschirm. Ohne Grafik tippst du die Zahlen aus der Nachricht der Bank in den Generator.
      </p>
    </div>
  );
}
