import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { kontenplanSuche } from "../../../lib/kontenplan-auswahl.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { kontenplanDatei } from "../../../server/modules/jahreserklaerung/index.ts";
import { today } from "../../../server/today.ts";

/** Kontenplan als Datei: /api/kontenplan/csv oder /pdf mit derselben Abfrage wie die Seite */
export const Route = createFileRoute("/api/kontenplan/$format")({
  server: {
    handlers: {
      GET: lesend<"format">(async ({ request, params }) => {
        const format = z.enum(["csv", "pdf"]).safeParse(params.format);
        const suche = kontenplanSuche.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!format.success || !suche.success) return new Response("Nicht gefunden", { status: 404 });
        const datei = await kontenplanDatei(format.data, suche.data, today());
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      }),
    },
  },
});
