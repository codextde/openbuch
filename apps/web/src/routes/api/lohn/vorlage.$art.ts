import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { requireUser } from "../../../server/rollen.ts";
import { fileResponse } from "../../../server/file-response.ts";
import { VORLAGE_ARTEN, vorlagePdf } from "../../../server/modules/personalakte/index.ts";
import { today } from "../../../server/today.ts";

/** Vorlage zur Einstellung als PDF: /api/lohn/vorlage/<Art>, mit ?person=<id> vorausgefüllt */
export const Route = createFileRoute("/api/lohn/vorlage/$art")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const art = z.enum(VORLAGE_ARTEN).safeParse(params.art);
        const person = z.uuid().nullable().safeParse(new URL(request.url).searchParams.get("person"));
        if (!art.success || !person.success) return new Response("Nicht gefunden", { status: 404 });
        const datei = await vorlagePdf(user.id, art.data, person.data, today());
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
