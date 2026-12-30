import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { requireUser } from "../../../server/rollen.ts";
import { fileResponse } from "../../../server/file-response.ts";
import { krankheitPdf } from "../../../server/modules/lohn/index.ts";
import { protokolliere } from "../../../server/modules/personalakte/index.ts";
import { today } from "../../../server/today.ts";

/** Werte zu einer Krankheit als Blatt zum Abtippen: /api/lohn/krankmeldung/<Abwesenheit>/krankmeldung, /vorerkrankungen oder /verdienst */
export const Route = createFileRoute("/api/lohn/krankmeldung/$id/$blatt")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const art = z.enum(["krankmeldung", "vorerkrankungen", "verdienst"]).safeParse(params.blatt);
        const datei = id.success && art.success ? await krankheitPdf(id.data, art.data, today()) : null;
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        await protokolliere(user.id, [{ employeeId: datei.employeeId, gegenstand: datei.titel }], true);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
