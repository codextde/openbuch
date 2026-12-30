import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { requireUser } from "../../../server/rollen.ts";
import { fileResponse } from "../../../server/file-response.ts";
import { arbeitsbescheinigungPdf } from "../../../server/modules/lohn/index.ts";
import { protokolliere } from "../../../server/modules/personalakte/index.ts";
import { today } from "../../../server/today.ts";

/** Werte für die Arbeitsbescheinigung (§ 312 SGB III) als PDF: /api/lohn/arbeitsbescheinigung/<Mitarbeiter> */
export const Route = createFileRoute("/api/lohn/arbeitsbescheinigung/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const datei = id.success ? await arbeitsbescheinigungPdf(id.data, today()) : null;
        if (!id.success || !datei) return new Response("Nicht gefunden", { status: 404 });
        await protokolliere(user.id, [{ employeeId: id.data, gegenstand: datei.titel }], true);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
