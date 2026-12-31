import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { meineMeldung } from "../../../server/modules/lohn/index.ts";
import { rateLimited } from "../../../server/modules/mcp/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

const JE_MINUTE = 20;

/** Bescheinigung über eine eigene Meldung zur Sozialversicherung: /api/meine-unterlagen/meldung/<Vermerk> */
export const Route = createFileRoute("/api/meine-unterlagen/meldung/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        // Das PDF entsteht jedes Mal neu, das kostet Rechenzeit
        if (rateLimited(`meldung:${user.id}`, Date.now(), 1, JE_MINUTE))
          return new Response("Zu viele Anfragen, bitte kurz warten.", { status: 429, headers: { "Retry-After": "60" } });
        const id = z.uuid().safeParse(params.id);
        const datei = id.success ? await meineMeldung(user.id, id.data, today()) : null;
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
