import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { requireUser } from "../../../server/rollen.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { zahlungslisteDatei } from "../../../server/modules/sv-meldungen/index.ts";
import { today } from "../../../server/today.ts";

/** Zahlungen eines Lohnmonats an Beschäftigte, Kassen und Finanzamt: /api/lohn/zahlungsliste/<Jahr>/<Monat>/pdf oder /csv */
export const Route = createFileRoute("/api/lohn/zahlungsliste/$jahr/$monat/$format")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const jahr = z.coerce.number().pipe(yearSchema).safeParse(params.jahr);
        const monat = z.coerce.number().int().min(1).max(12).safeParse(params.monat);
        const format = z.enum(["pdf", "csv"]).safeParse(params.format);
        if (!jahr.success || !monat.success || !format.success) return new Response("Nicht gefunden", { status: 404 });
        const datei = await zahlungslisteDatei(jahr.data, monat.data, format.data, today());
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
