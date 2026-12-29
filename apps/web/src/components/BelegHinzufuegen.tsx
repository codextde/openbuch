import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useAction } from "../lib/use-action.ts";
import { uploadDocuments } from "../server/functions/documents-upload.ts";
import { BELEG_DATEITYPEN } from "./DocumentUpload.tsx";
import { Icon } from "./Icon.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { UploadButton } from "./UploadButton.tsx";

/** Beleg gleich auf der Übersicht: ablegen, auswählen oder fotografieren. Danach geht es zum Beleg, bei mehreren zur Liste */
export function BelegHinzufuegen() {
  const upload = useServerFn(uploadDocuments);
  const navigate = useNavigate();
  const { busy, notice, run } = useAction();
  const [dragging, setDragging] = useState(false);

  const senden = (files: File[]) => {
    if (files.length === 0 || busy) return;
    const form = new FormData();
    for (const file of files) form.append("files", file);
    void run(async () => {
      const ergebnisse = await upload({ data: form });
      const fehler = ergebnisse.flatMap((e) => (e.error ? [e.error] : []));
      if (fehler.length > 0) throw new Error(fehler.join(" "));
      const [einer] = ergebnisse;
      await navigate(einer?.id && ergebnisse.length === 1 ? { to: "/belege/$id", params: { id: einer.id } } : { to: "/belege" });
    });
  };

  return (
    <section className="card" aria-labelledby="beleg-hinzufuegen">
      <div
        className={`dropzone dropzone-kompakt${dragging ? " dragging" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          senden([...event.dataTransfer.files]);
        }}
      >
        <Icon name="receipt" size={28} />
        <h2 id="beleg-hinzufuegen" className="dropzone-titel" style={{ margin: 0, fontSize: 14 }}>
          {busy ? "Wird abgelegt …" : "Beleg hinzufügen"}
        </h2>
        <p className="small muted dropzone-hinweis">
          <span className="pointer-fine">PDF, Foto oder E-Rechnung hierher ziehen</span>
          <span className="camera-only-text">Fotografieren oder Datei wählen</span>
        </p>
        <div className="actions">
          <UploadButton className="btn camera-only" accept="image/*" capture="environment" disabled={busy} inputLabel="Beleg fotografieren" onFiles={senden}>
            Foto aufnehmen
          </UploadButton>
          <UploadButton className="btn" multiple accept={BELEG_DATEITYPEN} disabled={busy} inputLabel="Belegdateien auswählen" onFiles={senden}>
            Dateien auswählen
          </UploadButton>
        </div>
      </div>
      <NoticeBanner notice={notice} />
    </section>
  );
}
