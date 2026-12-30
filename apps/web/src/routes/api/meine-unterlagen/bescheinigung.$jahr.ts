import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { meineBescheinigung } from "../../../server/modules/lohn/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Ausdruck der eigenen Lohnsteuerbescheinigung: /api/meine-unterlagen/bescheinigung/<Jahr> */
export const Route = createFileRoute("/api/meine-unterlagen/bescheinigung/$jahr")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const jahr = z.coerce.number().pipe(yearSchema).safeParse(params.jahr);
        const datei = jahr.success ? await meineBescheinigung(user.id, jahr.data, today()) : null;
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
