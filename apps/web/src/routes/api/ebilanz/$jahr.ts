import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { UserError } from "../../../server/errors.ts";
import { fileResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { lesend } from "../../../server/lese-route.ts";
import { ebilanzDatei } from "../../../server/modules/jahreserklaerung/index.ts";
import { today } from "../../../server/today.ts";

/** E-Bilanz eines Jahres als Datei für ein anderes Programm: /api/ebilanz/2025?format=xbrl oder csv */
export const Route = createFileRoute("/api/ebilanz/$jahr")({
  server: {
    handlers: {
      GET: lesend<"jahr">(async ({ params, request }) => {
        const year = yearSchema.safeParse(Number(params.jahr));
        const format = z.enum(["xbrl", "csv"]).safeParse(new URL(request.url).searchParams.get("format"));
        if (!year.success || !format.success) return new Response("Nicht gefunden", { status: 404 });
        try {
          const { inhalt, filename, mimeType } = await ebilanzDatei(year.data, format.data, today());
          return fileResponse(new TextEncoder().encode(inhalt), { mimeType, filename }, true);
        } catch (error) {
          if (error instanceof UserError) return new Response(error.message, { status: 409, headers: { "Content-Type": "text/plain; charset=utf-8" } });
          throw error;
        }
      }),
    },
  },
});
