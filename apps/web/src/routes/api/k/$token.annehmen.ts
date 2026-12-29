import { createFileRoute } from "@tanstack/react-router";
import { belegOf } from "../../../server/modules/kundenlinks/index.ts";
import { anfrageIp, annahmeSchema, annehmen, PORTAL_ACTOR, VeraltetError, portalAnfrage } from "../../../server/modules/kundenportal/index.ts";

/** Verbindliche Annahme eines Angebots durch den Kunden */
export const Route = createFileRoute("/api/k/$token/annehmen")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        portalAnfrage(request, params.token, annahmeSchema, async ({ link, daten }) => {
          if (link.kind !== "angebot") throw new VeraltetError("Kein Angebot.");
          const quelle = { weg: "online" as const, link, ip: anfrageIp(request), userAgent: request.headers.get("user-agent") ?? "" };
          const { mail } = await annehmen(PORTAL_ACTOR, belegOf(link).id, daten, quelle);
          return { mail };
        }),
    },
  },
});
