import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { gewinnAusAbfrage, gewinnWahl } from "../../../lib/gewinn-auswahl.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { gewinnDatei } from "../../../server/modules/auswertungen/index.ts";
import { euerVordruckDatei } from "../../../server/modules/jahreserklaerung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../../../server/modules/stammdaten/index.ts";
import { today } from "../../../server/today.ts";

/**
 * EÜR bzw. GuV als Datei: /api/auswertungen/gewinn/csv oder /pdf mit der Auswahl der Seite; `position` nur diese Zeile mit ihren
 * Buchungen, `vordruck=1` die Zeilen der Anlage EÜR mit Kennung für das ganze Jahr
 */
export const Route = createFileRoute("/api/auswertungen/gewinn/$format")({
  server: {
    handlers: {
      GET: lesend<"format">(async ({ request, params }) => {
        const format = z.enum(["csv", "pdf"]).safeParse(params.format);
        const abfrage = new URL(request.url).searchParams;
        const vordruck = abfrage.get("vordruck") === "1";
        abfrage.delete("vordruck");
        const suche = gewinnAusAbfrage(abfrage);
        if (!format.success || !suche) return new Response("Nicht gefunden", { status: 404 });
        const { jahr, zeitraum } = gewinnWahl(suche, wirtschaftsjahrEinstellung(await loadCompany()));
        const datei = vordruck ? await euerVordruckDatei(jahr, format.data, today()) : await gewinnDatei(zeitraum, suche.position, format.data, today());
        if (!datei) return new Response("Diese Zeile gibt es im Zeitraum nicht.", { status: 404 });
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      }),
    },
  },
});
