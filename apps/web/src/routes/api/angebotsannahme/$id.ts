import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { annahmeAblage } from "../../../server/modules/kundenportal/index.ts";
import { requireUser } from "../../../server/rollen.ts";

/** Angebot mit der Seite über seine Annahme: /api/angebotsannahme/<id der Antwort>, mit ?download als Datei */
export const Route = createFileRoute("/api/angebotsannahme/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const file = id.success ? await annahmeAblage(id.data) : null;
        if (!file) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(file.bytes, { mimeType: "application/pdf", filename: file.filename }, new URL(request.url).searchParams.has("download"));
      },
    },
  },
});
