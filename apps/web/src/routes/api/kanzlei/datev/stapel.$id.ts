import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { UserError } from "../../../../server/errors.ts";
import { lesend } from "../../../../server/lese-route.ts";
import { gesendeterStapel } from "../../../../server/modules/kanzleiversand/index.ts";

/** Der Buchungsstapel, wie er an DATEV ging */
export const Route = createFileRoute("/api/kanzlei/datev/stapel/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ params }) => {
        if (!z.uuid().safeParse(params.id).success) return new Response("Ungültige Übertragung", { status: 400 });
        try {
          const { bytes, filename } = await gesendeterStapel(params.id);
          return new Response(new Uint8Array(bytes), {
            headers: {
              "Content-Type": "text/csv; charset=windows-1252",
              "Content-Disposition": `attachment; filename="${filename}"`,
              "Cache-Control": "private, no-store",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          if (error instanceof UserError) return new Response(error.message, { status: 404 });
          throw error;
        }
      }),
    },
  },
});
