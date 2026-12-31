import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { erstattungPdf } from "../../../server/modules/lohn/index.ts";
import { protokolliere } from "../../../server/modules/personalakte/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Werte eines gestellten Erstattungsantrags als Blatt: /api/lohn/erstattung/<Abwesenheit>/2026-05 */
export const Route = createFileRoute("/api/lohn/erstattung/$id/$monat")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const datei = id.success ? await erstattungPdf(id.data, params.monat, today()) : null;
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        await protokolliere(user.id, [{ employeeId: datei.employeeId, gegenstand: datei.titel }], true);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
