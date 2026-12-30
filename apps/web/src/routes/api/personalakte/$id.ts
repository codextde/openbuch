import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { requireUser } from "../../../server/rollen.ts";
import { fileResponse } from "../../../server/file-response.ts";
import { dokumentOeffnen } from "../../../server/modules/personalakte/index.ts";

/** Dokument der Personalakte: /api/personalakte/<id>, ?download lädt herunter; beides steht danach im Änderungsprotokoll */
export const Route = createFileRoute("/api/personalakte/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        if (!id.success) return new Response("Nicht gefunden", { status: 404 });
        const herunterladen = new URL(request.url).searchParams.has("download");
        const datei = await dokumentOeffnen(user.id, id.data, herunterladen);
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(datei.bytes, datei, herunterladen);
      },
    },
  },
});
