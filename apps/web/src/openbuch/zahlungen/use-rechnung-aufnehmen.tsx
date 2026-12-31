import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ChangeEvent, useRef } from "react";
import { BELEG_DATEITYPEN } from "../../components/DocumentUpload.tsx";
import type { useAction } from "../../lib/use-action.ts";
import { uploadDocuments } from "../../server/functions/documents-upload.ts";

/**
 * Eine Rechnung fotografieren oder als Datei wählen und gleich überweisen: Der Beleg wird abgelegt und ausgelesen, auf seiner
 * Seite geht danach das ausgefüllte Formular auf. Das Handy bietet bei der Auswahl die Kamera an.
 */
export function useRechnungAufnehmen({ run, setNotice }: Pick<ReturnType<typeof useAction>, "run" | "setNotice">) {
  const eingabe = useRef<HTMLInputElement>(null);
  const hochladen = useServerFn(uploadDocuments);
  const navigate = useNavigate();

  function gewaehlt(event: ChangeEvent<HTMLInputElement>) {
    const [datei] = event.target.files ?? [];
    event.target.value = "";
    if (!datei) return;
    void run(async () => {
      const form = new FormData();
      form.append("files", datei);
      const [ergebnis] = await hochladen({ data: form });
      if (!ergebnis?.id) return setNotice({ tone: "danger", text: ergebnis?.error ?? "Die Datei ließ sich nicht ablegen." });
      await navigate({ to: "/belege/$id", params: { id: ergebnis.id }, search: { ueberweisen: true } });
    });
  }

  return {
    waehlen: () => eingabe.current?.click(),
    feld: (
      <input
        ref={eingabe}
        type="file"
        accept={BELEG_DATEITYPEN}
        aria-label="Rechnung zum Überweisen"
        aria-hidden="true"
        tabIndex={-1}
        className="visually-hidden"
        onChange={gewaehlt}
      />
    ),
  };
}
