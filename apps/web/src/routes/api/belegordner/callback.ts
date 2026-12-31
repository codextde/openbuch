import { createFileRoute } from "@tanstack/react-router";
import { UserError } from "../../../server/errors.ts";
import { beendeCloud } from "../../../server/modules/belegordner/index.ts";
import { schreibsperre } from "../../../server/nur-lesen.ts";
import { requireUser } from "../../../server/rollen.ts";

const OHNE_SPUR = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

/** Rückleitung von Microsoft, Google oder Dropbox, nur in der Sitzung des Inhabers, der die Anmeldung begonnen hat; das Ergebnis zeigt die Seite */
export const Route = createFileRoute("/api/belegordner/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const sperre = schreibsperre();
        if (sperre) return sperre;
        const params = new URL(request.url).searchParams;
        const wert = (name: string) => params.get(name) ?? "";
        try {
          const rueckleitung = { state: wert("state"), code: wert("code"), error: wert("error"), beschreibung: wert("error_description") };
          const { art } = await beendeCloud(user.id, rueckleitung);
          return new Response(null, { status: 303, headers: { location: `/einstellungen/belegordner?cloud=${art}`, ...OHNE_SPUR } });
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
          return new Response(error.message, { status: 400, headers: OHNE_SPUR });
        }
      },
    },
  },
});
