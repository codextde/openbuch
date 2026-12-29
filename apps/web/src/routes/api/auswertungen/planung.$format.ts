import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { planDatei } from "../../../server/modules/auswertungen/index.ts";
import { today } from "../../../server/today.ts";

/** Ein Plan als Datei: /api/auswertungen/planung/csv?plan=… oder /pdf (A4 quer) */
export const Route = createFileRoute("/api/auswertungen/planung/$format")({
  server: {
    handlers: {
      GET: lesend<"format">(async ({ request, params }) => {
        const format = z.enum(["csv", "pdf"]).safeParse(params.format);
        const id = z.uuid().safeParse(new URL(request.url).searchParams.get("plan"));
        const datei = format.success && id.success ? await planDatei(id.data, format.data, today()) : null;
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      }),
    },
  },
});
