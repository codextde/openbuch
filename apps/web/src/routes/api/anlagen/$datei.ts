import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ERSTES_JAHR, laufendesJahr, LETZTES_JAHR } from "../../../lib/jahre.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { anlageKartePdf, anlagenEtikettenPdf, anlagenverzeichnisDatei } from "../../../server/modules/buchhaltung/index.ts";
import { loadCompany } from "../../../server/modules/stammdaten/index.ts";
import { today } from "../../../server/today.ts";

const suche = z.object({ jahr: z.coerce.number().int().min(ERSTES_JAHR).max(LETZTES_JAHR).optional(), id: z.uuid().optional() });
const nichtGefunden = () => new Response("Nicht gefunden", { status: 404 });
const pdfAntwort = (datei: { pdf: Uint8Array; filename: string } | null) =>
  datei ? fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true) : nichtGefunden();

/** Anlagen als Datei: /api/anlagen/verzeichnis.pdf und .csv je Jahr, /karte.pdf je Anlage, /etiketten.pdf für alle oder eine */
export const Route = createFileRoute("/api/anlagen/$datei")({
  server: {
    handlers: {
      GET: lesend<"datei">(async ({ request, params }) => {
        const angaben = suche.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!angaben.success) return nichtGefunden();
        const { id } = angaben.data;
        const jahr = angaben.data.jahr ?? laufendesJahr((await loadCompany()).wirtschaftsjahrBeginn);
        if (params.datei === "karte.pdf") return id ? pdfAntwort(await anlageKartePdf(id, today())) : nichtGefunden();
        if (params.datei === "etiketten.pdf") return pdfAntwort(await anlagenEtikettenPdf(jahr, id ?? null, today()));
        if (params.datei !== "verzeichnis.pdf" && params.datei !== "verzeichnis.csv") return nichtGefunden();
        const datei = await anlagenverzeichnisDatei(jahr, params.datei === "verzeichnis.csv" ? "csv" : "pdf", today());
        return datei.format === "csv" ? csvResponse(datei.csv, datei.filename) : pdfAntwort(datei);
      }),
    },
  },
});
