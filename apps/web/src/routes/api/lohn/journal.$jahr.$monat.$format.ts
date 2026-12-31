import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { lohnjournalDatei } from "../../../server/modules/lohn/index.ts";
import { journalProtokollieren } from "../../../server/modules/personalakte/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Lohnjournal: /api/lohn/journal/<Jahr>/<Monat oder „jahr“>/pdf oder /csv */
export const Route = createFileRoute("/api/lohn/journal/$jahr/$monat/$format")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const jahr = z.coerce.number().pipe(yearSchema).safeParse(params.jahr);
        const monat = z.union([z.literal("jahr").transform(() => null), z.coerce.number().int().min(1).max(12)]).safeParse(params.monat);
        const format = z.enum(["pdf", "csv"]).safeParse(params.format);
        if (!jahr.success || !monat.success || !format.success) return new Response("Nicht gefunden", { status: 404 });
        const datei = await lohnjournalDatei(jahr.data, monat.data, format.data, today());
        await journalProtokollieren(user.id, { jahr: jahr.data, monat: monat.data, employeeIds: datei.employeeIds }, true);
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
