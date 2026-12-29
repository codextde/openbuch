import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { belegOriginalLaden, bildAlsJpeg, loadDocumentFile, weitereDateiLaden } from "../../../server/modules/belege/index.ts";
import { sniff } from "../../../server/storage.ts";

const nichtGefunden = () => new Response("Nicht gefunden", { status: 404 });

/** Längste Seite eines umgewandelten HEIC-Fotos in Pixeln */
const KANTE = 2400;

const suchteil = z.enum(["weitere", "original", "beleg"]).catch("weitere");

async function laden(art: z.infer<typeof suchteil>, id: string) {
  if (art === "original") return belegOriginalLaden(id);
  if (art === "weitere") return weitereDateiLaden(id);
  const datei = await loadDocumentFile(id);
  return datei && { ...datei, mimeType: sniff(datei.bytes)?.mimeType ?? "application/octet-stream" };
}

/**
 * Weitere Datei eines Belegs, mit `?art=original` eine Datei, aus deren Seiten er entstand. `?bild` liefert ein HEIC-Foto als
 * JPEG, damit es jeder Browser zeigt, mit `?art=beleg` auch das der Belegdatei; 415, wenn der Server HEIC nicht lesen kann.
 */
export const Route = createFileRoute("/api/belegdatei/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ request, params }) => {
        const suche = new URL(request.url).searchParams;
        const id = z.uuid().safeParse(params.id);
        const datei = id.success ? await laden(suchteil.parse(suche.get("art") ?? undefined), id.data) : null;
        if (!datei) return nichtGefunden();
        if (!suche.has("bild") || datei.mimeType !== "image/heic") return fileResponse(datei.bytes, datei, suche.has("download"));
        const jpeg = await bildAlsJpeg(datei.bytes, KANTE).catch(() => null);
        if (!jpeg) return new Response("Dieser Server kann HEIC nicht anzeigen", { status: 415 });
        return fileResponse(jpeg, { mimeType: "image/jpeg", filename: `${datei.filename}.jpg` }, false);
      }),
    },
  },
});
