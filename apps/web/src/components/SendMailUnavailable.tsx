import { useEffect, useRef } from "react";
import { RechtLink } from "../openbuch/rechte/use-recht.tsx";

/** Solange der Entwurf fehlt: Er lädt noch, ließ sich nicht laden, oder es gibt keinen E-Mail-Zugang */
export function FormUnavailable({
  loading,
  error,
  onCancel,
  pdf,
}: {
  loading: boolean;
  error: string | null;
  onCancel: (() => void) | undefined;
  /** Adresse des PDFs: Ohne Zugang verschickt man es selbst */
  pdf?: string | undefined;
}) {
  if (loading && !error)
    return (
      <p className="small muted" style={{ margin: 0 }}>
        Lädt …
      </p>
    );
  if (!error) return <OhneZugang pdf={pdf} onCancel={onCancel} />;
  return (
    <>
      <div className="banner banner-danger" role="alert">
        {error}
      </div>
      {onCancel && <CancelButton onCancel={onCancel} />}
    </>
  );
}

function OhneZugang({ pdf, onCancel }: { pdf: string | undefined; onCancel: (() => void) | undefined }) {
  return (
    <>
      <p className="small" style={{ margin: 0 }}>
        Für den Versand fehlt noch der E-Mail-Zugang.{pdf && " Du kannst das PDF auch herunterladen und selbst verschicken."}
      </p>
      <div className="actions">
        {onCancel && <CancelButton onCancel={onCancel} nurKnopf />}
        {pdf && (
          <a className="btn" href={pdf} download>
            PDF herunterladen
          </a>
        )}
        <RechtLink className="btn btn-primary" to="/einstellungen" search={{ bereich: "email" }}>
          E-Mail einrichten
        </RechtLink>
      </div>
    </>
  );
}

/** Nimmt den Fokus: Der Knopf, der das Formular geöffnet hat, ist nicht mehr da */
function CancelButton({ onCancel, nurKnopf = false }: { onCancel: () => void; nurKnopf?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  const knopf = (
    <button type="button" className="btn" ref={button} onClick={onCancel}>
      Abbrechen
    </button>
  );
  return nurKnopf ? knopf : <div className="actions">{knopf}</div>;
}
