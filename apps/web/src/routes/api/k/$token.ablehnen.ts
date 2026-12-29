import { createFileRoute } from "@tanstack/react-router";
import { belegOf } from "../../../server/modules/kundenlinks/index.ts";
import { ablehnen, ablehnungSchema, anfrageIp, PORTAL_ACTOR, VeraltetError, portalAnfrage } from "../../../server/modules/kundenportal/index.ts";

/** Ablehnung eines Angebots durch den Kunden, mit freiwilligem Grund */
export const Route = createFileRoute("/api/k/$token/ablehnen")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        portalAnfrage(request, params.token, ablehnungSchema, async ({ link, daten }) => {
          if (link.kind !== "angebot") throw new VeraltetError("Kein Angebot.");
          const quelle = { weg: "online" as const, link, ip: anfrageIp(request), userAgent: request.headers.get("user-agent") ?? "" };
          await ablehnen(PORTAL_ACTOR, belegOf(link).id, daten.grund, quelle);
          return {};
        }),
    },
  },
});
