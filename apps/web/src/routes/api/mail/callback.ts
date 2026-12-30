import { createFileRoute } from "@tanstack/react-router";
import { UserError } from "../../../server/errors.ts";
import { warneVorPostwechsel } from "../../../server/modules/konto/index.ts";
import { beendePostfach } from "../../../server/modules/mail/index.ts";
import { schreibsperre } from "../../../server/nur-lesen.ts";
import { requireUser } from "../../../server/rollen.ts";

const OHNE_SPUR = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

/** Rückleitung von Google oder Microsoft, nur in der Sitzung des Inhabers, der die Anmeldung begonnen hat; das Ergebnis steht an der Karte */
export const Route = createFileRoute("/api/mail/callback")({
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
          await beendePostfach(
            user.id,
            { state: wert("state"), code: wert("code"), error: wert("error"), beschreibung: wert("error_description") },
            new Date(),
            (address) => warneVorPostwechsel(`Der E-Mail-Versand wechselt gerade zum Postfach ${address}. Diese E-Mail kommt noch über den bisherigen Zugang.`),
          );
          return new Response(null, { status: 303, headers: { location: "/einstellungen?bereich=email", ...OHNE_SPUR } });
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
          return new Response(error.message, { status: 400, headers: OHNE_SPUR });
        }
      },
    },
  },
});
