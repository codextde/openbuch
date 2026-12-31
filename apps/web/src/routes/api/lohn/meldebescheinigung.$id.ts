import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { meldebescheinigungPdf } from "../../../server/modules/lohn/index.ts";
import { meldungProtokollieren } from "../../../server/modules/personalakte/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Bescheinigung für die Person über eine abgegebene Meldung (§ 28a Abs. 5 SGB IV): /api/lohn/meldebescheinigung/<Vermerk> */
export const Route = createFileRoute("/api/lohn/meldebescheinigung/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const datei = id.success ? await meldebescheinigungPdf(id.data, today()) : null;
        if (!id.success || !datei) return new Response("Nicht gefunden", { status: 404 });
        const herunterladen = new URL(request.url).searchParams.has("download");
        await meldungProtokollieren(user.id, id.data, herunterladen);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, herunterladen);
      },
    },
  },
});
