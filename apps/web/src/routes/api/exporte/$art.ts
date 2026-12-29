import { createFileRoute } from "@tanstack/react-router";
import { EXPORT_ARTEN, exportAbfrage } from "../../../lib/export-auswahl.ts";
import { csvResponse, zipResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { zeitraumExport } from "../../../server/modules/archiv/index.ts";

/** Downloads der Seite „Exporte“ für einen freien Zeitraum: /api/exporte/bankumsaetze?von=2026-03-01&bis=2026-03-31, auch für die Steuerberatung */
export const Route = createFileRoute("/api/exporte/$art")({
  server: {
    handlers: {
      GET: lesend<"art">(async ({ params, request }) => {
        const art = EXPORT_ARTEN.find((a) => a === params.art);
        if (!art) return new Response("Diesen Export gibt es nicht.", { status: 404 });
        const abfrage = exportAbfrage.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!abfrage.success) return new Response(abfrage.error.issues.find((i) => i.code === "custom")?.message ?? "Zeitraum nicht möglich", { status: 400 });
        const datei = await zeitraumExport(art, abfrage.data);
        if ("fehler" in datei) return new Response(datei.fehler, { status: 409 });
        return "csv" in datei ? csvResponse(datei.csv, datei.filename) : zipResponse(datei.strom, datei.filename);
      }),
    },
  },
});
