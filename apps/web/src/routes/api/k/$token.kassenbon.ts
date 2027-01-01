import { createFileRoute } from "@tanstack/react-router";
import { fileResponse } from "../../../server/file-response.ts";
import { anfrageIp, GRENZE_DATEI, versuchZaehlen } from "../../../server/modules/kundenlinks/index.ts";
import { kassenbonZumLink } from "../../../server/modules/ladenkasse/index.ts";

/** Beleg der Ladenkasse, den ein Kunde mit dem QR-Code vom Bildschirm öffnet */
export const Route = createFileRoute("/api/k/$token/kassenbon")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        if (!(await versuchZaehlen(GRENZE_DATEI, `kassenbon:${anfrageIp(request)}`))) return new Response("Zu viele Anfragen", { status: 429 });
        const datei = await kassenbonZumLink(params.token);
        return datei ? fileResponse(datei.bytes, datei, false) : new Response("Nicht gefunden", { status: 404 });
      },
    },
  },
});
