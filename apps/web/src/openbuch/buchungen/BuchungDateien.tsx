import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { UploadButton } from "../../components/UploadButton.tsx";
import { errorMessage, formatDate } from "../../lib/format.ts";
import { getBuchungDateien, uploadBuchungDateien } from "../../server/functions/openbuch-buchungen.ts";

export const ANHANGTYPEN = "application/pdf,image/jpeg,image/png,image/webp,image/heic";

type Datei = Awaited<ReturnType<typeof getBuchungDateien>>[number];

/** Dateien an einer Buchung von Hand, in der aufgeklappten Zeile des Journals; dazu kommen nur neue */
export function BuchungDateien({ entryId, text, inhaber }: { entryId: string; text: string; inhaber: boolean }) {
  const laden = useServerFn(getBuchungDateien);
  const hochladen = useServerFn(uploadBuchungDateien);
  const [dateien, setDateien] = useState<Datei[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    laden({ data: entryId }).then(setDateien, (e: unknown) => setError(errorMessage(e)));
  }, [entryId, laden]);

  async function anhaengen(files: File[]) {
    if (files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("entryId", entryId);
      for (const file of files) form.append("files", file);
      setDateien(await hochladen({ data: form }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!inhaber && !error && !dateien?.length) return null;
  return (
    <div className="buchung-dateien">
      {dateien && dateien.length > 0 && (
        <ul>
          {dateien.map((datei) => (
            <li key={datei.id}>
              <NewTabLink href={`/api/buchungsdatei/${datei.id}`}>{datei.filename}</NewTabLink>{" "}
              <span className="small muted">vom {formatDate(datei.hinzugefuegtAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="error" role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      )}
      {inhaber && (
        <UploadButton
          className="btn btn-sm"
          multiple
          accept={ANHANGTYPEN}
          disabled={busy || !dateien}
          inputLabel={`Datei an „${text}“ anhängen`}
          onFiles={anhaengen}
        >
          {busy ? "Lädt hoch …" : "Datei anhängen"}
        </UploadButton>
      )}
    </div>
  );
}
