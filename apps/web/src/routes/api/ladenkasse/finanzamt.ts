import { createFileRoute } from "@tanstack/react-router";
import { zipResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { toReadableStream } from "../../../server/modules/archiv/index.ts";
import { finanzamtPaket, LadenkasseError, zeitraumSchema } from "../../../server/modules/ladenkasse/index.ts";

/** „Für das Finanzamt“: /api/ladenkasse/finanzamt?kasseId=…&von=2027-01-01&bis=2027-12-31, DSFinV-K und TSE-Aufzeichnungen als ZIP */
export const Route = createFileRoute("/api/ladenkasse/finanzamt")({
  server: {
    handlers: {
      GET: lesend(async ({ request }) => {
        const abfrage = zeitraumSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!abfrage.success) return new Response(abfrage.error.issues[0]?.message ?? "Zeitraum nicht möglich", { status: 400 });
        try {
          const { filename, strom } = await finanzamtPaket(abfrage.data);
          return zipResponse(toReadableStream(strom), filename);
        } catch (error) {
          if (error instanceof LadenkasseError) return new Response(error.message, { status: 404 });
          throw error;
        }
      }),
    },
  },
});
