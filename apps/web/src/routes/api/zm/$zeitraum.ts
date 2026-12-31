import { parseZmKey, periodKey, ZM_PORTAL_MAX, zmPortaldatei } from "@haben/core";
import { createFileRoute } from "@tanstack/react-router";
import { fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { zmOverview } from "../../../server/modules/umsatzsteuer/index.ts";

/** Zeilen der nächsten Meldung oder Berichtigung als Datei für den Import in Mein ELSTER oder im BZStOnline-Portal */
export const Route = createFileRoute("/api/zm/$zeitraum")({
  server: {
    handlers: {
      GET: lesend<"zeitraum">(async ({ params }) => {
        const period = parseZmKey(params.zeitraum);
        if (!period) return new Response("Nicht gefunden", { status: 404 });
        const { issues, naechste } = await zmOverview(period);
        const fehler = issues.filter((i) => i.tone === "error");
        if (fehler.length > 0) return new Response(fehler.map((i) => i.text).join(" "), { status: 409 });
        if (naechste.zeilen.length === 0) return new Response("Es gibt keine Zeilen zu melden.", { status: 409 });
        if (naechste.zeilen.length > ZM_PORTAL_MAX) return new Response(`Der Import nimmt höchstens ${ZM_PORTAL_MAX} Zeilen an.`, { status: 409 });
        const inhalt = new TextEncoder().encode(zmPortaldatei(naechste.zeilen));
        return fileResponse(inhalt, { mimeType: "text/csv", filename: `ZM-${periodKey(period)}.csv` }, true);
      }),
    },
  },
});
