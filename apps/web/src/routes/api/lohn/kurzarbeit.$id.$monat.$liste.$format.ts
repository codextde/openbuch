import { createFileRoute } from "@tanstack/react-router";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { kurzarbeitDatei, kurzarbeitDateiSchema, LohnError } from "../../../server/modules/lohn/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Abrechnungsliste für die Agentur für Arbeit (`agentur`) oder die Krankenkasse (`kasse-<Betriebsnummer>`), als PDF oder CSV */
export const Route = createFileRoute("/api/lohn/kurzarbeit/$id/$monat/$liste/$format")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const wahl = kurzarbeitDateiSchema.safeParse(params);
        if (!wahl.success) return new Response("Nicht gefunden", { status: 404 });
        try {
          const datei = await kurzarbeitDatei(wahl.data, today());
          return datei.format === "csv"
            ? csvResponse(datei.csv, datei.filename)
            : fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
        } catch (error) {
          if (error instanceof LohnError) return new Response(error.message, { status: 400 });
          throw error;
        }
      },
    },
  },
});
