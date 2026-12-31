import { AKTE_ARTEN } from "@haben/core";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { alleLstbAusdrucke } from "../../../server/modules/lohn/index.ts";
import { protokolliere } from "../../../server/modules/personalakte/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Alle übermittelten Lohnsteuerbescheinigungen eines Jahres in einem PDF: /api/lohn/bescheinigungen/<Jahr> */
export const Route = createFileRoute("/api/lohn/bescheinigungen/$jahr")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const jahr = z.coerce.number().pipe(yearSchema).safeParse(params.jahr);
        const datei = jahr.success ? await alleLstbAusdrucke(jahr.data, today()) : null;
        if (!jahr.success || !datei) return new Response("Nicht gefunden", { status: 404 });
        await protokolliere(
          user.id,
          datei.employeeIds.map((employeeId) => ({ employeeId, gegenstand: `${AKTE_ARTEN.lstb.label} ${jahr.data}` })),
          true,
        );
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
