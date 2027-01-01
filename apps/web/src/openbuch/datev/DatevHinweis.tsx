import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { getDatevUmgebungen } from "../../server/functions/datev-verbindung.ts";

/** Unter Exporte und Einstellungen › Export, nur wenn OpenBuch mit DATEV verbunden ist; ohne Verbindung steht hier nichts */
export function DatevHinweis() {
  const laden = useServerFn(getDatevUmgebungen);
  const [umgebungen, setUmgebungen] = useState<Awaited<ReturnType<typeof getDatevUmgebungen>>>([]);
  useEffect(() => {
    laden().then(setUmgebungen, () => undefined);
  }, [laden]);
  const [umgebung] = umgebungen;
  if (!umgebung) return null;
  return (
    <div className="banner banner-info banner-aktion" role="note">
      <span>
        {umgebung === "sandbox"
          ? "OpenBuch ist mit der Testumgebung von DATEV verbunden."
          : "OpenBuch ist mit DATEV verbunden: Monate mit Buchungen und Belegen gehen direkt hinaus."}
      </span>
      <Link className="btn btn-sm" to="/exporte/datev">
        Monate ansehen
      </Link>
    </div>
  );
}

/** Einstellungen › Meine Steuerberatung, nur für Inhaber */
export const DatevEinrichtenKarte = () => (
  <section className="card stack" aria-labelledby="datev-direkt-heading">
    <h2 id="datev-direkt-heading">Direkt an DATEV übertragen</h2>
    <p className="small muted" style={{ margin: 0 }}>
      Buchungen und Belegbilder eines Monats gehen ohne Datei in den Bestand deiner Kanzlei. Dafür brauchst du die Client-ID einer App, die DATEV freigegeben
      hat.
    </p>
    <div className="actions">
      <Link className="btn" to="/einstellungen/datev">
        Verbindung zu DATEV
      </Link>
    </div>
  </section>
);
