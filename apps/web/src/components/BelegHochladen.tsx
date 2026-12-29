import { useEffect, useState } from "react";
import { errorMessage } from "../lib/format.ts";
import { AuthKarte } from "./AuthKarte.tsx";
import { BELEG_DATEITYPEN } from "./DocumentUpload.tsx";
import { UploadButton } from "./UploadButton.tsx";

interface Stand {
  frei: number;
  bis: string;
}
type Meldung = { ok: boolean; text: string };

const NICHT_ERREICHBAR = "OpenBuch ist gerade nicht erreichbar. Versuch es gleich noch einmal.";

async function anfrage<T>(token: string, body?: FormData): Promise<T> {
  const response = await fetch("/api/beleg-upload", { method: body ? "POST" : "GET", headers: { "x-upload-token": token }, ...(body ? { body } : {}) });
  const json = (await response.json().catch(() => null)) as (T & { fehler?: string }) | null;
  if (!response.ok || !json) throw new Error(json?.fehler ?? NICHT_ERREICHBAR);
  return json;
}

const uhrzeit = (iso: string) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const anzahl = (n: number) => (n === 1 ? "1 Datei" : `${n} Dateien`);

/** Karte der Seite /hochladen: zeigt nur, wie lange der Link gilt und was gerade angekommen ist */
export function BelegHochladen() {
  const [token, setToken] = useState("");
  const [stand, setStand] = useState<Stand | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [meldungen, setMeldungen] = useState<Meldung[]>([]);

  useEffect(() => {
    const ausAdresse = window.location.hash.slice(1);
    if (!ausAdresse) {
      setFehler("In der Adresse fehlt der Schlüssel des Links. Öffne ihn noch einmal vollständig.");
      return;
    }
    setToken(ausAdresse);
    anfrage<Stand>(ausAdresse)
      .then(setStand)
      .catch((error: unknown) => setFehler(errorMessage(error)));
  }, []);

  async function senden(files: File[]) {
    setBusy(true);
    setMeldungen([]);
    // Nacheinander: Bricht die Verbindung ab, ist klar, welche Dateien da sind
    for (const file of files) {
      const form = new FormData();
      form.append("datei", file);
      try {
        const { frei } = await anfrage<{ frei: number }>(token, form);
        setStand((bisher) => bisher && { ...bisher, frei });
        setMeldungen((liste) => [...liste, { ok: true, text: `${file.name} ist angekommen.` }]);
      } catch (error) {
        const grund = errorMessage(error);
        setMeldungen((liste) => [...liste, { ok: false, text: grund.startsWith(file.name) ? grund : `${file.name}: ${grund}` }]);
      }
    }
    setBusy(false);
  }

  return (
    <AuthKarte titel="Belege hochladen">
      {fehler && <p role="alert">{fehler}</p>}
      {!fehler && !stand && <p className="muted">Link wird geprüft …</p>}
      {stand && (
        <>
          <p>
            {stand.frei > 0
              ? `PDF, Foto oder E-Rechnung, je bis 20 MB. Noch ${anzahl(stand.frei)}, der Link gilt bis ${uhrzeit(stand.bis)} Uhr.`
              : "Alle Dateien sind da. Du kannst die Seite schließen."}
          </p>
          {stand.frei > 0 && (
            <div className="actions">
              <UploadButton className="btn camera-only" accept="image/*" capture="environment" disabled={busy} inputLabel="Foto aufnehmen" onFiles={senden}>
                Foto aufnehmen
              </UploadButton>
              <UploadButton className="btn btn-primary" multiple accept={BELEG_DATEITYPEN} disabled={busy} inputLabel="Dateien auswählen" onFiles={senden}>
                {busy ? "Wird hochgeladen …" : "Dateien auswählen"}
              </UploadButton>
            </div>
          )}
        </>
      )}
      <div role="status">
        {meldungen.length > 0 && (
          <ul className="upload-messages" style={{ paddingLeft: 0 }}>
            {meldungen.map((m, i) => (
              <li key={i} className={`banner banner-${m.ok ? "ok" : "danger"}`}>
                {m.text}
              </li>
            ))}
          </ul>
        )}
      </div>
    </AuthKarte>
  );
}
