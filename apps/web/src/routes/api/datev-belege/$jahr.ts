import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { datevZeitraumZuArt } from "../../../lib/datev-zeitraum.ts";
import { lesend } from "../../../server/lese-route.ts";
import { datevPaket } from "../../../server/modules/archiv/index.ts";
import { DatevExportError } from "../../../server/modules/auswertungen/index.ts";

const anfrage = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  modus: z.enum(["stapel", "vorschlag"]),
  von: z.coerce.number().int().min(0),
  bis: z.coerce.number().int().min(1),
  stand: z.string().regex(/^[a-f0-9]{16}$/),
});

/** Ein Teil des Belegpakets für DATEV Belegtransfer; Teile und `stand` kommen aus getDatevPaketPlan */
export const Route = createFileRoute("/api/datev-belege/$jahr")({
  server: {
    handlers: {
      GET: lesend<"jahr">(async ({ params, request }) => {
        const { searchParams } = new URL(request.url);
        const wahl = anfrage.safeParse({ ...Object.fromEntries(searchParams), year: params.jahr });
        const zeitraum = datevZeitraumZuArt(searchParams.get("zeitraum") ?? "");
        if (!wahl.success || !zeitraum) return new Response("Ungültige Auswahl", { status: 400 });
        try {
          const { strom, filename } = await datevPaket({
            ...wahl.data,
            zeitraum: zeitraum === "jahr" ? undefined : zeitraum,
            nachbuchungen: searchParams.has("nachbuchungen"),
          });
          return new Response(strom, {
            headers: {
              "Content-Type": "application/zip",
              "Content-Disposition": `attachment; filename="${filename}"`,
              "Cache-Control": "private, no-store",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          if (error instanceof DatevExportError) return new Response(error.message, { status: 409 });
          throw error;
        }
      }),
    },
  },
});
