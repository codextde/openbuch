import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { meineAbrechnung } from "../../../server/modules/lohn/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Eigene Entgeltabrechnung als PDF: /api/meine-unterlagen/abrechnung/<id>; eine fremde gibt es hier nicht */
export const Route = createFileRoute("/api/meine-unterlagen/abrechnung/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const datei = id.success ? await meineAbrechnung(user.id, id.data, today()) : null;
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(datei.data, datei, new URL(request.url).searchParams.has("download"));
      },
    },
  },
});
