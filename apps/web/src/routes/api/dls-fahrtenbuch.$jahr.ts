import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { HINWEIS_HEADER, hinweisHeader } from "../../lib/download.ts";
import { zipResponse } from "../../server/file-response.ts";
import { yearSchema } from "../../server/functions/schemas.ts";
import { ArchiveError, dlsFahrtenbuchZip, toReadableStream } from "../../server/modules/archiv/index.ts";
import { requireUser } from "../../server/rollen.ts";

/** Fahrtenbücher der Firmenwagen eines Kalenderjahres für die Lohnsteuer-Prüfung: /api/dls-fahrtenbuch/<Jahr> */
export const Route = createFileRoute("/api/dls-fahrtenbuch/$jahr")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const jahr = z.coerce.number().pipe(yearSchema).safeParse(params.jahr);
        if (!jahr.success) return new Response("Nicht gefunden", { status: 404 });
        try {
          const zip = await dlsFahrtenbuchZip(jahr.data, new Date());
          const antwort = zipResponse(toReadableStream(zip.strom), zip.filename);
          if (zip.hinweise.length > 0) antwort.headers.set(HINWEIS_HEADER, hinweisHeader(zip.hinweise));
          return antwort;
        } catch (error) {
          if (error instanceof ArchiveError) return new Response(error.message, { status: 400 });
          throw error;
        }
      },
    },
  },
});
