import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { freierZeitraumFehler, HOECHSTENS_JAHRE } from "../../../lib/jahre.ts";
import { journalSuche } from "../../../lib/journal-auswahl.ts";
import { UserError } from "../../../server/errors.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { journalDatei } from "../../../server/modules/buchhaltung/index.ts";
import { today } from "../../../server/today.ts";

/** Journal als Datei: /api/buchungen/csv oder /pdf mit derselben Auswahl wie die Seite (journalAdresse) */
export const Route = createFileRoute("/api/buchungen/$format")({
  server: {
    handlers: {
      GET: lesend<"format">(async ({ request, params }) => {
        const format = z.enum(["csv", "pdf"]).safeParse(params.format);
        const suche = journalSuche.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!format.success || !suche.success) return new Response("Nicht gefunden", { status: 404 });
        const { von, bis } = suche.data;
        const fehler = von && bis ? freierZeitraumFehler({ von, bis }, HOECHSTENS_JAHRE) : "Der Zeitraum fehlt.";
        if (fehler) return new Response(fehler, { status: 400 });
        try {
          const datei = await journalDatei(format.data, suche.data, today());
          if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
          return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
        } catch (error) {
          if (error instanceof UserError) return new Response(error.message, { status: 409 });
          throw error;
        }
      }),
    },
  },
});
