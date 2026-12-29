import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { createContext, type ReactNode, useContext, useState } from "react";
import { errorMessage } from "../../lib/format.ts";
import { uploadDocuments } from "../../server/functions/documents-upload.ts";
import { BELEG_DATEITYPEN } from "../DocumentUpload.tsx";
import { UploadButton } from "../UploadButton.tsx";

interface Stand {
  abgelegt: number;
  doppelt: string[];
  fehler: string[];
}

const Upload = createContext<{ busy: boolean; stand: Stand | null; sende: (files: File[]) => Promise<void> } | null>(null);

/** Belege direkt von der Übersicht hochladen: Knöpfe im Seitenkopf, das Ergebnis darunter */
export function BelegUploadBereich({ children }: { children: ReactNode }) {
  const router = useRouter();
  const upload = useServerFn(uploadDocuments);
  const [busy, setBusy] = useState(false);
  const [stand, setStand] = useState<Stand | null>(null);

  async function sende(files: File[]) {
    setBusy(true);
    setStand(null);
    try {
      const form = new FormData();
      for (const file of files) form.append("files", file);
      const ergebnisse = await upload({ data: form });
      setStand({
        abgelegt: ergebnisse.filter((e) => !e.error && !e.duplicate).length,
        doppelt: ergebnisse.filter((e) => !e.error && e.duplicate).map((e) => e.filename),
        fehler: ergebnisse.flatMap((e) => (e.error ? [e.error] : [])),
      });
      await router.invalidate();
    } catch (error) {
      setStand({ abgelegt: 0, doppelt: [], fehler: [errorMessage(error)] });
    } finally {
      setBusy(false);
    }
  }

  return <Upload.Provider value={{ busy, stand, sende }}>{children}</Upload.Provider>;
}

export function BelegUploadKnoepfe() {
  const { busy, sende } = useContext(Upload)!;
  return (
    <>
      <UploadButton className="btn camera-only" accept="image/*" capture="environment" disabled={busy} inputLabel="Beleg fotografieren" onFiles={sende}>
        Beleg fotografieren
      </UploadButton>
      <UploadButton className="btn" multiple accept={BELEG_DATEITYPEN} disabled={busy} inputLabel="Belege hochladen" onFiles={sende}>
        {busy ? "Wird abgelegt …" : "Beleg hochladen"}
      </UploadButton>
    </>
  );
}

export function BelegUploadErgebnis() {
  const { stand } = useContext(Upload)!;
  if (!stand) return null;
  return (
    <div role="status" className="schnellupload">
      {stand.abgelegt > 0 && (
        <p className="banner banner-ok">
          {stand.abgelegt === 1 ? "1 Beleg abgelegt." : `${stand.abgelegt} Belege abgelegt.`}{" "}
          <Link to="/belege" search={{ status: "pruefen" }}>
            Belege prüfen
          </Link>
        </p>
      )}
      {stand.doppelt.length > 0 && <p className="banner banner-info">Schon vorhanden, nicht doppelt abgelegt: {stand.doppelt.join(", ")}</p>}
      {stand.fehler.map((text) => (
        <p key={text} className="banner banner-danger">
          {text}
        </p>
      ))}
    </div>
  );
}
