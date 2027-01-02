import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { formatDateTime } from "../../lib/format.ts";
import type { decideDatev } from "../../server/functions/datev-verbindung.ts";

export type Entscheidung = Parameters<typeof decideDatev>[0]["data"]["was"];

type Antwort = Exclude<Entscheidung, "nachsehen">;
const ANTWORTEN = {
  ungewiss: [
    { value: "angekommen", label: "Ja, alle Buchungen sind da" },
    { value: "nicht_angekommen", label: "Nein, dort steht keine davon" },
  ],
  doppelt: [
    { value: "geloescht", label: "Dieser ist gelöscht, der andere ist noch da" },
    { value: "anderer_geloescht", label: "Der andere ist gelöscht, dieser ist noch da" },
  ],
} satisfies Record<string, { value: Antwort; label: string }[]>;

/** Wo DATEV keine klare Antwort gab oder einen Stapel zweimal hat. `onFragen` fehlt, wenn OpenBuch DATEV dazu nicht mehr fragen kann */
export function Entscheiden({
  lauf: { id, status, meldung, erstelltAm, uebergebenAm },
  titel,
  busy,
  onFragen,
  onEntscheiden,
}: {
  lauf: { id: string; status: string; meldung: string | null; erstelltAm: Date; uebergebenAm: Date | null };
  titel: string;
  busy: boolean;
  onFragen: (() => void) | null;
  onEntscheiden: (was: Antwort) => void;
}) {
  const [fragt, setFragt] = useState(false);
  const [antwort, setAntwort] = useState<Antwort | null>(null);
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
        {doppelt ? "Ein Stapel ist gelöscht" : "Ergebnis eintragen"}
      </button>
      <ConfirmDialog
        open={fragt}
        title={doppelt ? `${titel}: Welchen Stapel hat die Kanzlei gelöscht?` : `${titel}: Hat die Kanzlei diesen Stapel?`}
        confirmLabel="Eintragen"
        danger
        gesperrt={antwort === null}
        acknowledge={doppelt ? "Die Kanzlei hat in DATEV genau einen der beiden gelöscht" : "Die Kanzlei hat in DATEV nach genau diesem Stapel gesehen"}
        onConfirm={() => antwort && onEntscheiden(antwort)}
        onClose={schliessen}
      >
        <p>
          Gefragt ist nach dem Stapel vom {formatDateTime(uebergebenAm ?? erstelltAm)}, Reference-Id {id}. Ein anderer für denselben Monat kann gleich heißen.
        </p>
        {meldung && <p>{meldung}</p>}
        {doppelt ? (
          <p>
            Was nur im gelöschten stand, ist danach wieder offen. Sind beide noch da, stehen die Buchungen weiter doppelt: Prüfen kann OpenBuch das nicht, und
            es erinnert dann auch nicht mehr daran.
          </p>
        ) : (
          <>
            <p>Ist alles da, sendet OpenBuch diese Buchungen nicht mehr. Stimmt das nicht, fehlen sie der Kanzlei.</p>
            <p>Steht dort nichts, kannst du den Monat noch einmal senden. Stimmt das nicht, stehen die Buchungen danach doppelt.</p>
            <p className="small muted">Hat DATEV nur einen Teil, klär zuerst mit der Kanzlei, wie sie damit umgeht. Trag erst danach ein, was gilt.</p>
          </>
        )}
        <Optionsfelder label="Antwort der Kanzlei" options={ANTWORTEN[doppelt ? "doppelt" : "ungewiss"]} value={antwort} onChange={setAntwort} />
      </ConfirmDialog>
    </div>
  );
}
