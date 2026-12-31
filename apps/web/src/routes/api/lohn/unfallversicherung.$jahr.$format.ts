import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { lohnnachweisDatei } from "../../../server/modules/sv-meldungen/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Lohnnachweis eines Jahres mit den Werten je Person: /api/lohn/unfallversicherung/<Jahr>/pdf oder /csv */
export const Route = createFileRoute("/api/lohn/unfallversicherung/$jahr/$format")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const jahr = z.coerce.number().pipe(yearSchema).safeParse(params.jahr);
        const format = z.enum(["pdf", "csv"]).safeParse(params.format);
        const datei = jahr.success && format.success ? await lohnnachweisDatei(jahr.data, format.data, today()) : null;
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
