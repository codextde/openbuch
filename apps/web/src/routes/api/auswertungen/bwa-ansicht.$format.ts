import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { bwaAnsichtAusAbfrage, bwaAnsichtWahl } from "../../../lib/bwa-ansichten.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { bwaAnsichtDatei } from "../../../server/modules/auswertungen/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../../../server/modules/stammdaten/index.ts";
import { today } from "../../../server/today.ts";

/** Weitere Ansichten der BWA als Datei: /api/auswertungen/bwa-ansicht/csv oder /pdf (A4 quer), Abfrage wie auf der Seite */
export const Route = createFileRoute("/api/auswertungen/bwa-ansicht/$format")({
  server: {
    handlers: {
      GET: lesend<"format">(async ({ request, params }) => {
        const format = z.enum(["csv", "pdf"]).safeParse(params.format);
        const suche = bwaAnsichtAusAbfrage(new URL(request.url).searchParams);
        if (!format.success || !suche) return new Response("Nicht gefunden", { status: 404 });
        const wahl = bwaAnsichtWahl(suche, wirtschaftsjahrEinstellung(await loadCompany()));
        const datei = await bwaAnsichtDatei(wahl, suche.leer === 1, format.data, today());
        if (!datei) return new Response("Für diesen Zeitraum gibt es die Ansicht nicht.", { status: 404 });
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      }),
    },
  },
});
