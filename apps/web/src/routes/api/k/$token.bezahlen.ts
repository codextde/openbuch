import { createFileRoute } from "@tanstack/react-router";
import { portalAnfrage, portalBezahlen, zahlungSchema } from "../../../server/modules/kundenportal/index.ts";

/** Beginn einer Online-Zahlung: nennt die Seite des Zahlungsdienstleisters, auf die der Browser danach wechselt */
export const Route = createFileRoute("/api/k/$token/bezahlen")({
  server: {
    handlers: {
      POST: ({ request, params }) => portalAnfrage(request, params.token, zahlungSchema, ({ link, daten }) => portalBezahlen(link, daten)),
    },
  },
});
