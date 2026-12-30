import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { loadMailFile } from "../../../server/modules/mail/index.ts";
import { requireUser } from "../../../server/rollen.ts";

/** Anhang einer E-Mail-Vorlage oder eine im Versandformular hochgeladene Datei */
export const Route = createFileRoute("/api/versanddatei/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "verkauf");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const file = id.success ? await loadMailFile(id.data) : null;
        if (!file) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(file.bytes, file, new URL(request.url).searchParams.has("download"));
      },
    },
  },
});
