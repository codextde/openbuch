import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { lohnbuchungDatei } from "../../../server/modules/lohnbuero/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { loadFile } from "../../../server/storage.ts";

/** Unterlage einer Lohnbuchung: Lohnjournal oder Datei des Lohnbüros */
export const Route = createFileRoute("/api/lohnbuchung/$id/$datei")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const ids = z.object({ id: z.uuid(), datei: z.uuid() }).safeParse(params);
        const file = ids.success && (await lohnbuchungDatei(ids.data.id, ids.data.datei));
        if (!file) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(await loadFile(file.sha256), file, new URL(request.url).searchParams.has("download"));
      },
    },
  },
});
