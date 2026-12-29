import { createFileRoute } from "@tanstack/react-router";
import { anfrageIp, belegOf } from "../../../server/modules/kundenlinks/index.ts";
import { PORTAL_ACTOR, VeraltetError, widerrufen, widerrufSchema, portalAnfrage } from "../../../server/modules/kundenportal/index.ts";

/** Widerruf eines online geschlossenen Vertrags (§ 356a BGB) */
export const Route = createFileRoute("/api/k/$token/widerrufen")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        portalAnfrage(request, params.token, widerrufSchema, async ({ link, daten }) => {
          if (link.kind !== "angebot") throw new VeraltetError("Kein Angebot.");
          return { mail: await widerrufen(PORTAL_ACTOR, belegOf(link).id, daten, anfrageIp(request)) };
        }),
    },
  },
});
