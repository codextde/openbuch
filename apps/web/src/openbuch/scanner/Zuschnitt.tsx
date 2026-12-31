import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { type Ecken, GANZES_BILD, istKonvex, type Punkt } from "./geometrie.ts";

const NAMEN = ["Ecke oben links", "Ecke oben rechts", "Ecke unten rechts", "Ecke unten links"];
const PFEILE: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const LUPE = 116;
const ZOOM = 2.5;

const begrenzt = ({ x, y }: Punkt): Punkt => ({ x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) });

interface Props {
  foto: Blob;
  ecken: Ecken;
  onFertig: (ecken: Ecken) => void;
  onAbbrechen: () => void;
}

/** Die vier Ecken des Blatts auf dem Foto zurechtziehen; unter dem Finger zeigt eine Lupe die Stelle, die er verdeckt */
export function Zuschnitt({ foto, ecken: start, onFertig, onAbbrechen }: Props) {
  const [ecken, setEcken] = useState(start);
  const [bild, setBild] = useState<{ adresse: string; breite: number; hoehe: number } | null>(null);
  const [zieht, setZieht] = useState<number | null>(null);
  const rahmen = useRef<HTMLDivElement>(null);
  const versatz = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const adresse = URL.createObjectURL(foto);
    const img = new Image();
    img.onload = () => setBild({ adresse, breite: img.naturalWidth, hoehe: img.naturalHeight });
    img.src = adresse;
    return () => URL.revokeObjectURL(adresse);
  }, [foto]);

  // Eine Ecke, die das Viereck überkreuzt, bleibt stehen
  const setze = (i: number, punkt: Punkt) =>
    setEcken((alt) => {
      const neu = alt.map((p, n) => (n === i ? begrenzt(punkt) : p)) as Ecken;
      return istKonvex(neu) ? neu : alt;
    });

  function greifen(event: PointerEvent<HTMLButtonElement>, i: number) {
    const flaeche = rahmen.current!.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    // Der Finger trifft die Ecke nie genau; sie springt beim Anfassen nicht zu ihm
    versatz.current = { x: ecken[i]!.x - (event.clientX - flaeche.left) / flaeche.width, y: ecken[i]!.y - (event.clientY - flaeche.top) / flaeche.height };
    setZieht(i);
  }

  function ziehen(event: PointerEvent<HTMLButtonElement>, i: number) {
    if (zieht !== i) return;
    const flaeche = rahmen.current!.getBoundingClientRect();
    setze(i, { x: (event.clientX - flaeche.left) / flaeche.width + versatz.current.x, y: (event.clientY - flaeche.top) / flaeche.height + versatz.current.y });
  }

  function tasten(event: KeyboardEvent, i: number) {
    const richtung = PFEILE[event.key];
    if (!richtung) return;
    event.preventDefault();
    const schritt = event.shiftKey ? 0.03 : 0.005;
    setze(i, { x: ecken[i]!.x + richtung[0] * schritt, y: ecken[i]!.y + richtung[1] * schritt });
  }

  const punkte = ecken.map((p) => `${p.x},${p.y}`).join(" ");
  const gezogen = zieht === null ? null : ecken[zieht]!;
  const breite = rahmen.current?.clientWidth ?? 0;
  const hoehe = rahmen.current?.clientHeight ?? 0;
  return (
    <main className="scan scan-dunkel">
      <header className="scan-kopf">
        <span className="scan-knopf" aria-hidden="true" />
        <h1>Zuschneiden</h1>
        <span className="scan-knopf" aria-hidden="true" />
      </header>
      <div className="scan-flaeche scan-zuschnitt">
        {bild && (
          <div ref={rahmen} className="scan-foto" style={{ aspectRatio: `${bild.breite} / ${bild.hoehe}` }}>
            <img src={bild.adresse} alt="Foto des Belegs" draggable={false} />
            <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
              <path fillRule="evenodd" d={`M0 0H1V1H0Z M${ecken.map((p) => `${p.x} ${p.y}`).join(" L")}Z`} />
              <polygon points={punkte} />
            </svg>
            {ecken.map((p, i) => (
              <button
                key={NAMEN[i]}
                type="button"
                className="scan-ecke"
                data-zieht={zieht === i || undefined}
                aria-label={NAMEN[i]}
                aria-description="Mit den Pfeiltasten verschieben"
                style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                onPointerDown={(event) => greifen(event, i)}
                onPointerMove={(event) => ziehen(event, i)}
                onPointerUp={() => setZieht(null)}
                onPointerCancel={() => setZieht(null)}
                onKeyDown={(event) => tasten(event, i)}
              />
            ))}
            {gezogen && (
              <span
                className="scan-lupe"
                aria-hidden="true"
                style={{
                  [gezogen.x < 0.5 ? "right" : "left"]: 8,
                  backgroundImage: `url(${bild.adresse})`,
                  backgroundSize: `${breite * ZOOM}px ${hoehe * ZOOM}px`,
                  backgroundPosition: `${LUPE / 2 - gezogen.x * breite * ZOOM}px ${LUPE / 2 - gezogen.y * hoehe * ZOOM}px`,
                }}
              />
            )}
          </div>
        )}
      </div>
      <footer className="scan-fuss scan-fuss-knoepfe">
        <button type="button" className="btn" onClick={onAbbrechen}>
          Abbrechen
        </button>
        <button type="button" className="btn" onClick={() => setEcken(GANZES_BILD)}>
          <Icon name="expand" />
          Ganzes Foto
        </button>
        <button type="button" className="btn btn-primary" onClick={() => onFertig(ecken)}>
          Übernehmen
        </button>
      </footer>
    </main>
  );
}
