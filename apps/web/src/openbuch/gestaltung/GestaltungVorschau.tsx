import { useId, useState } from "react";
import type { LetterheadDesign, LetterheadDesignInput } from "@haben/core";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { useMarkenprofil } from "../../components/markenprofil-kontext.ts";
import { useRenderedSheet } from "../../lib/use-rendered-sheet.ts";
import { renderLayoutMuster } from "../../server/functions/layouts.ts";

interface Props {
  design: LetterheadDesign;
  /** Noch nicht gespeicherte Änderungen der Karte */
  aenderungen: LetterheadDesignInput;
  /** Woran das Blatt sonst hängt, etwa Logo und Briefpapier */
  stand?: string | null;
}

/** Beispielrechnung mit den Einstellungen dieser Karte, schon vor dem Speichern; gesetzt wird sie erst nach dem Aufklappen */
export function GestaltungVorschau({ karte, offen = false, ...props }: Props & { karte: string; offen?: boolean }) {
  const [auf, setAuf] = useState(offen);
  const id = useId();
  return (
    <div className="gestaltung-vorschau">
      <EinklappAbschnitt id={id} titel="Vorschau" name={`Vorschau: ${karte}`} offen={auf} onOffen={setAuf}>
        {auf && <Blaetter {...props} />}
      </EinklappAbschnitt>
    </div>
  );
}

function Blaetter({ design, aenderungen, stand = null }: Props) {
  const profil = useMarkenprofil();
  const ref = design.layouts.rechnung;
  const { sheet, failure, refresh } = useRenderedSheet(
    renderLayoutMuster,
    { ref, optionen: design.layoutOptions[ref.id], profil, gestaltung: aenderungen },
    JSON.stringify([stand, design]),
    true,
  );
  if (!sheet) {
    return failure ? (
      <div role="alert">
        <p className="small">{failure}</p>
        <button type="button" className="btn btn-sm" onClick={() => void refresh()}>
          Erneut versuchen
        </button>
      </div>
    ) : (
      <p className="small muted" role="status">
        Vorschau wird gesetzt …
      </p>
    );
  }
  return (
    <>
      <div className="gestaltung-blaetter">
        {Array.from({ length: sheet.pages }, (_, seite) => (
          <span key={seite} className="layout-kachel-seite" style={{ aspectRatio: `${sheet.width} / ${sheet.height}` }}>
            <img
              draggable={false}
              src={sheet.url}
              alt={`Beispielrechnung, Seite ${seite + 1} von ${sheet.pages}`}
              style={{ height: `${sheet.pages * 100}%`, top: `${seite * -100}%` }}
            />
          </span>
        ))}
      </div>
      {failure && (
        <p className="small" role="alert">
          {failure}
        </p>
      )}
      <p className="small muted">Rechnung mit Beispieldaten in deinem Layout für Rechnungen, mit den Änderungen aus dieser Karte.</p>
    </>
  );
}
