import { createFileRoute } from "@tanstack/react-router";
import { belegOf } from "../../../server/modules/kundenlinks/index.ts";
import { annahmeSchema, auftragNachAuswahl, VeraltetError, portalAnfrage } from "../../../server/modules/kundenportal/index.ts";

/** Der Auftrag nach einer Auswahl optionaler Positionen und Varianten, für die laufende Summe auf der Seite */
export const Route = createFileRoute("/api/k/$token/summe")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        portalAnfrage(
          request,
          params.token,
          annahmeSchema.pick({ auswahl: true }),
          async ({ link, daten }) => {
            if (link.kind !== "angebot") throw new VeraltetError("Kein Angebot.");
            return auftragNachAuswahl(belegOf(link).id, daten.auswahl);
          },
          "rechnen",
        ),
    },
  },
});
