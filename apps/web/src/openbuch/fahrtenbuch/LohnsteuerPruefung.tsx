import { DLS_FAHRTENBUCH_AB } from "@haben/core";
import { useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { downloadFrom } from "../../lib/download.ts";
import { useAction } from "../../lib/use-action.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { FirmenwagenDialog } from "./FirmenwagenDialog.tsx";

/** Karte am betrieblichen Fahrzeug: Fahrer und Fahrzeugschein eintragen, ab 2027 die Datei für die Lohnsteuer-Prüfung laden */
export function LohnsteuerPruefung({ fahrzeugId, jahr }: { fahrzeugId: string; jahr: number }) {
  const darf = useRecht("lohn");
  const [offen, setOffen] = useState(false);
  const { busy, notice, setNotice, run } = useAction();
  if (!darf) return null;
  return (
    <section className="card" aria-labelledby="lohnsteuer-pruefung-heading">
      <div className="editor-karten-kopf">
        <div style={{ minWidth: 0 }}>
          <h2 id="lohnsteuer-pruefung-heading">Lohnsteuer-Prüfung</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Fährt ein Mitarbeiter den Wagen auch privat und rechnest du ihn nach dem Fahrtenbuch ab? Für Fahrten ab {DLS_FAHRTENBUCH_AB} verlangt das Finanzamt
            bei einer Prüfung eine Datei nach festem Muster.
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-sm" onClick={() => setOffen(true)}>
            Fahrer und Fahrzeug
          </button>
          {jahr >= DLS_FAHRTENBUCH_AB && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const hinweis = await downloadFrom(`/api/dls-fahrtenbuch/${jahr}`, `DLS-Fahrtenbuch-${jahr}.zip`);
                  if (hinweis) setNotice({ tone: "info", text: hinweis });
                })
              }
            >
              Datei {jahr} laden
            </button>
          )}
        </div>
      </div>
      <NoticeBanner notice={notice} />
      {offen && (
        <FirmenwagenDialog
          fahrzeugId={fahrzeugId}
          onClose={() => setOffen(false)}
          onDone={() => {
            setOffen(false);
            setNotice({ tone: "ok", text: "Angaben gespeichert." });
          }}
        />
      )}
    </section>
  );
}
