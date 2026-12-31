import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { UploadButton } from "../../components/UploadButton.tsx";
import { ausloeser, type Stand } from "./ausloeser.ts";
import { automatik, merkeAutomatik } from "./einstellung.ts";
import type { Ecken } from "./geometrie.ts";
import { type KameraStand, useKamera } from "./use-kamera.ts";
import { fotografiere, sucheBlatt } from "./verarbeiten.ts";

const ABSTAND_MS = 160;

const HINWEIS: Record<Stand, string> = {
  sucht: "Halte die Kamera über den Beleg",
  naeher: "Etwas näher heran",
  ruhig: "Ruhig halten …",
  aufgenommen: "Aufgenommen",
  ausloesen: "Ruhig halten …",
};

const OHNE_KAMERA: Record<Exclude<KameraStand, "startet" | "laeuft">, { titel: string; text: string }> = {
  abgelehnt: {
    titel: "Kein Zugriff auf die Kamera",
    text: "Erlaube die Kamera in den Einstellungen deines Browsers für diese Seite, oder wähle ein Foto.",
  },
  fehlt: { titel: "Keine Kamera gefunden", text: "Wähle stattdessen ein Foto vom Beleg." },
  unsicher: { titel: "Die Kamera braucht HTTPS", text: "Über eine Adresse ohne HTTPS gibt der Browser sie nicht frei. Wähle stattdessen ein Foto vom Beleg." },
};

interface Props {
  seiten: number;
  /** Bild der letzten Seite, führt zur Durchsicht */
  letzte?: string | undefined;
  beschaeftigt: boolean;
  onFoto: (foto: Blob, ecken: Ecken | null) => Promise<void>;
  onDateien: (dateien: File[]) => void;
  onWeiter: () => void;
  onSchliessen: () => void;
}

/** Die Kamera füllt den Bildschirm; das Blatt ist umrandet, sobald es gefunden ist, und wird auf Wunsch von selbst aufgenommen */
export function Kamera({ seiten, letzte, beschaeftigt, onFoto, onDateien, onWeiter, onSchliessen }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const kamera = useKamera(video, true);
  const [ecken, setEcken] = useState<Ecken | null>(null);
  const [stand, setStand] = useState<Stand>("sucht");
  const [auto, setAuto] = useState(automatik);
  const [blitz, setBlitz] = useState(0);
  const [format, setFormat] = useState<{ breite: number; hoehe: number } | null>(null);
  const regler = useRef(ausloeser());
  const laeuft = useRef(false);
  const laufend = kamera.stand === "laeuft";

  async function aufnehmen() {
    const quelle = video.current;
    if (!quelle?.videoWidth || laeuft.current || beschaeftigt) return;
    laeuft.current = true;
    setBlitz((n) => n + 1);
    try {
      const bild = await fotografiere(quelle);
      regler.current.aufgenommen(bild.ecken);
      await onFoto(bild.foto, bild.ecken);
    } finally {
      laeuft.current = false;
    }
  }
  const ausloesen = useRef(aufnehmen);
  ausloesen.current = aufnehmen;

  useEffect(() => {
    if (!laufend) return;
    const canvas = document.createElement("canvas");
    const schauen = () => {
      const quelle = video.current;
      if (quelle?.videoWidth && !document.hidden && !laeuft.current) {
        const gefunden = sucheBlatt(quelle, canvas);
        const neu = regler.current.sieht(gefunden, performance.now());
        setEcken(gefunden);
        setStand(neu);
        if (neu === "ausloesen" && auto) void ausloesen.current();
      }
    };
    schauen();
    const uhr = setInterval(schauen, ABSTAND_MS);
    return () => clearInterval(uhr);
  }, [laufend, auto]);

  const ohne = kamera.stand === "startet" || laufend ? null : OHNE_KAMERA[kamera.stand as keyof typeof OHNE_KAMERA];
  return (
    <main className="scan scan-dunkel">
      <header className="scan-kopf">
        <button type="button" className="scan-knopf" aria-label="Scanner schließen" onClick={onSchliessen}>
          <Icon name="close" size={22} />
        </button>
        <h1>Beleg scannen</h1>
        <div className="scan-schalter">
          {kamera.hatLicht && (
            <button type="button" className="scan-knopf" aria-label="Licht" aria-pressed={kamera.licht} onClick={() => void kamera.lichtSchalten()}>
              <Icon name="light" size={22} />
            </button>
          )}
          {laufend && (
            <button
              type="button"
              className="scan-knopf scan-auto"
              aria-pressed={auto}
              aria-label="Von selbst auslösen"
              onClick={() => {
                merkeAutomatik(!auto);
                setAuto(!auto);
              }}
            >
              Auto
            </button>
          )}
        </div>
      </header>

      <div className="scan-flaeche">
        {ohne ? (
          <div className="scan-ohne">
            <Icon name="camera" size={32} />
            <h2>{ohne.titel}</h2>
            <p>{ohne.text}</p>
            {kamera.stand === "abgelehnt" && (
              <button type="button" className="btn" onClick={kamera.nochmal}>
                Noch einmal versuchen
              </button>
            )}
          </div>
        ) : (
          <div className="scan-sucher" style={format ? { aspectRatio: `${format.breite} / ${format.hoehe}` } : undefined}>
            <video
              ref={video}
              playsInline
              muted
              autoPlay
              aria-label="Bild der Kamera"
              onLoadedMetadata={(e) => setFormat({ breite: e.currentTarget.videoWidth, hoehe: e.currentTarget.videoHeight })}
              onResize={(e) => setFormat({ breite: e.currentTarget.videoWidth, hoehe: e.currentTarget.videoHeight })}
            />
            {ecken && laufend && (
              <svg className="scan-rahmen" data-stand={stand} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                <polygon points={ecken.map((p) => `${p.x},${p.y}`).join(" ")} />
              </svg>
            )}
            {blitz > 0 && <span key={blitz} className="scan-blitz" aria-hidden="true" />}
          </div>
        )}
        {!ohne && (
          <p className="scan-hinweis" role="status">
            {laufend ? (seiten > 0 && stand === "aufgenommen" ? `Seite ${seiten} aufgenommen` : HINWEIS[stand]) : "Kamera startet …"}
          </p>
        )}
      </div>

      <footer className="scan-fuss">
        <div className="scan-links">
          {seiten > 0 ? (
            <button type="button" className="scan-stapel" aria-label={`Aufgenommene Seiten ansehen (${seiten})`} onClick={onWeiter}>
              {letzte && <img src={letzte} alt="" />}
              <span>{seiten}</span>
            </button>
          ) : (
            <UploadButton className="btn scan-datei" accept="image/*" multiple inputLabel="Fotos auswählen" onFiles={onDateien} disabled={beschaeftigt}>
              Fotos
            </UploadButton>
          )}
        </div>
        <button
          type="button"
          className="scan-ausloeser"
          aria-label="Aufnehmen"
          disabled={!laufend || beschaeftigt}
          onClick={() => void aufnehmen()}
          hidden={Boolean(ohne)}
        />
        <div className="scan-rechts">
          {seiten > 0 && (
            <button type="button" className="btn btn-primary" onClick={onWeiter} disabled={beschaeftigt}>
              Weiter
            </button>
          )}
        </div>
      </footer>
    </main>
  );
}
