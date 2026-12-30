import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { feststellungUebergabe } from "../../../server/modules/jahreserklaerung/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Übergabe zur Feststellung als Datei: /api/gesellschafter/feststellung/csv?jahr=2026 oder /pdf */
export const Route = createFileRoute("/api/gesellschafter/feststellung/$format")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const format = z.enum(["csv", "pdf"]).safeParse(params.format);
        const jahr = z.coerce.number().int().min(2000).max(2100).safeParse(new URL(request.url).searchParams.get("jahr"));
        if (!format.success || !jahr.success) return new Response("Nicht gefunden", { status: 404 });
        const datei = await feststellungUebergabe(jahr.data, format.data, today());
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      },
    },
  },
});
