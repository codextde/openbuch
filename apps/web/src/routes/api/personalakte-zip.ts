import { createFileRoute } from "@tanstack/react-router";
import { akteAdresse } from "../../lib/personalakte.ts";
import { zipResponse } from "../../server/file-response.ts";
import { AkteError, akteZip } from "../../server/modules/personalakte/index.ts";
import { requireUser } from "../../server/rollen.ts";
import { today } from "../../server/today.ts";

/** Dokumente der Personalakte als ZIP: /api/personalakte-zip?auswahl=<Schlüssel>,… oder mit den Filtern der Seite */
export const Route = createFileRoute("/api/personalakte-zip")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const { auswahl, ...filter } = akteAdresse.parse(Object.fromEntries(new URL(request.url).searchParams));
        try {
          const zip = await akteZip(user.id, auswahl ? { schluessel: auswahl.split(",") } : { filter }, today());
          return zipResponse(zip.strom, zip.filename);
        } catch (error) {
          if (error instanceof AkteError) return new Response(error.message, { status: 400 });
          throw error;
        }
      },
    },
  },
});
