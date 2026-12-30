import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { person } from "../../../server/functions/austausch-person.ts";
import { oeffneDatei } from "../../../server/modules/austausch/index.ts";
import { requireUser } from "../../../server/rollen.ts";

/** Datei aus dem Austausch mit der Steuerberatung */
export const Route = createFileRoute("/api/austausch/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const datei = id.success && (await oeffneDatei(person(user), id.data));
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(datei.bytes, datei, new URL(request.url).searchParams.has("download"));
      },
    },
  },
});
