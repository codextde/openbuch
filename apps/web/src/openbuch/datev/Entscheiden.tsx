import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import type { decideDatev } from "../../server/functions/datev-verbindung.ts";

export type Entscheidung = Parameters<typeof decideDatev>[0]["data"]["was"];

const ANTWORTEN = [
  { value: "angekommen", label: "Ja, alle Buchungen sind da" },
  { value: "nicht_angekommen", label: "Nein, dort steht keine davon" },
] as const;

/** Wo DATEV keine klare Antwort gab oder einen Stapel zweimal hat. `onFragen` fehlt, wenn OpenBuch DATEV dazu nicht mehr fragen kann */
export function Entscheiden({
  status,
  titel,
  busy,
  onFragen,
  onEntscheiden,
}: {
  status: "ungewiss" | "doppelt";
  titel: string;
  busy: boolean;
  onFragen: (() => void) | null;
  onEntscheiden: (was: Exclude<Entscheidung, "nachsehen">) => void;
}) {
  const [fragt, setFragt] = useState(false);
  const [antwort, setAntwort] = useState<(typeof ANTWORTEN)[number]["value"] | null>(null);
  const schliessen = () => {
    setFragt(false);
    setAntwort(null);
  };
  const doppelt = status === "doppelt";
  return (
    <div className="actions" style={{ marginTop: 8 }}>
      {onFragen && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onFragen}>
          DATEV noch einmal fragen
        </button>
      )}
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setFragt(true)}>
        {doppelt ? "Stapel ist gelöscht" : "Ergebnis eintragen"}
      </button>
      {doppelt ? (
        <ConfirmDialog
          open={fragt}
          title={`${titel}: Hat die Kanzlei den älteren Stapel gelöscht?`}
          confirmLabel="Als gelöscht eintragen"
          danger
          acknowledge="Die Kanzlei hat in DATEV genau diesen Stapel gelöscht"
          onConfirm={() => onEntscheiden("geloescht")}
          onClose={schliessen}
        >
          <p>Ist er noch da, stehen alle Buchungen weiter doppelt, und OpenBuch erinnert nicht mehr daran.</p>
          <p>Hat sie den neueren gelöscht, fehlt ihr, was nur darin stand. OpenBuch kann beides nicht prüfen.</p>
        </ConfirmDialog>
      ) : (
        <ConfirmDialog
          open={fragt}
          title={`${titel}: Hat die Kanzlei diesen Stapel?`}
          confirmLabel="Eintragen"
          danger
          gesperrt={antwort === null}
          acknowledge="Die Kanzlei hat in DATEV nachgesehen"
          onConfirm={() => antwort && onEntscheiden(antwort)}
          onClose={schliessen}
        >
          <p>Ist alles da, sendet OpenBuch diese Buchungen nicht mehr. Stimmt das nicht, fehlen sie der Kanzlei.</p>
          <p>Steht dort nichts, kannst du den Monat noch einmal senden. Stimmt das nicht, stehen die Buchungen danach doppelt.</p>
          <p className="small muted">Hat DATEV nur einen Teil, trägt die Kanzlei den Rest nach oder löscht den Stapel. Trag erst danach ein, was gilt.</p>
          <Optionsfelder label="Antwort der Kanzlei" options={ANTWORTEN} value={antwort} onChange={setAntwort} />
        </ConfirmDialog>
      )}
    </div>
  );
}
