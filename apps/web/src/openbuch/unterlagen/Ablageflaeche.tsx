import { type DragEvent, type ReactNode, useRef, useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAblage } from "./use-ablage.ts";

interface AblageflaecheProps {
  contactId: string;
  heute: string;
  onGeaendert: () => Promise<unknown>;
  children: ReactNode;
}

const mitDateien = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/** Nimmt Dateien an, die jemand vom Schreibtisch auf den Verlauf oder die Unterlagen zieht; der Weg über die Tastatur ist der Knopf daneben */
export function Ablageflaeche({ contactId, heute, onGeaendert, children }: AblageflaecheProps) {
  const { ablegen, notice, laeuft } = useAblage(contactId, heute, onGeaendert);
  const [darueber, setDarueber] = useState(false);
  /** Jedes Kind meldet Betreten und Verlassen; erst bei null ist die Datei draußen */
  const tiefe = useRef(0);
  const raus = () => {
    tiefe.current = 0;
    setDarueber(false);
  };
  return (
    <div
      className="ablageflaeche"
      onDragEnter={(event) => {
        if (!mitDateien(event)) return;
        tiefe.current += 1;
        setDarueber(true);
      }}
      onDragOver={(event) => mitDateien(event) && event.preventDefault()}
      onDragLeave={(event) => {
        if (!mitDateien(event)) return;
        tiefe.current -= 1;
        if (tiefe.current <= 0) raus();
      }}
      onDrop={(event) => {
        if (!mitDateien(event)) return;
        event.preventDefault();
        raus();
        void ablegen([...event.dataTransfer.files]);
      }}
    >
      {(laeuft || notice) && <NoticeBanner notice={laeuft ? { tone: "info", text: laeuft } : notice} />}
      {children}
      {darueber && (
        <div className="ablageflaeche-hinweis" aria-hidden="true">
          <span>Als Unterlage ablegen</span>
        </div>
      )}
    </div>
  );
}
