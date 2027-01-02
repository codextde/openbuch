import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import type { decideDatev } from "../../server/functions/datev-verbindung.ts";

export type Entscheidung = Parameters<typeof decideDatev>[0]["data"]["was"];

const ANTWORTEN = [
  { value: "angekommen", label: "Ja, der Stapel ist da" },
  { value: "nicht_angekommen", label: "Nein, er fehlt" },
] as const;

/** Wo DATEV keine klare Antwort gab. `fragbar`: OpenBuch ist noch mit diesem Mandanten verbunden */
export function Entscheiden({
  status,
  titel,
  fragbar,
  busy,
  onEntscheiden,
}: {
  status: "ungewiss" | "teilweise";
  titel: string;
  fragbar: boolean;
  busy: boolean;
  onEntscheiden: (was: Entscheidung) => void;
}) {
  const [fragt, setFragt] = useState(false);
  const [antwort, setAntwort] = useState<(typeof ANTWORTEN)[number]["value"] | null>(null);
  const schliessen = () => {
    setFragt(false);
    setAntwort(null);
  };
  if (status === "teilweise")
    return (
      <div className="actions" style={{ marginTop: 8 }}>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onEntscheiden("angekommen")}>
          Mit der Kanzlei geklärt
        </button>
      </div>
    );
  return (
    <div className="actions" style={{ marginTop: 8 }}>
      {fragbar && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onEntscheiden("nachsehen")}>
          DATEV noch einmal fragen
        </button>
      )}
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setFragt(true)}>
        Ergebnis eintragen
      </button>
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
        <p>Ist er da, sendet OpenBuch diese Buchungen nicht mehr. Stimmt das nicht, fehlen sie der Kanzlei.</p>
        <p>Fehlt er, kannst du den Monat noch einmal senden. Stimmt das nicht, stehen dort alle Buchungen doppelt.</p>
        <Optionsfelder label="Antwort der Kanzlei" options={ANTWORTEN} value={antwort} onChange={setAntwort} />
      </ConfirmDialog>
    </div>
  );
}
