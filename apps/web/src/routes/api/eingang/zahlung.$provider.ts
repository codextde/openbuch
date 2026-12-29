import { createFileRoute } from "@tanstack/react-router";
import { empfangeZahlungsmeldung } from "../../../server/modules/online-zahlung/index.ts";

/** Meldungen von Stripe, Mollie und PayPal; Unterschrift und Grenzen prüft das Modul */
export const Route = createFileRoute("/api/eingang/zahlung/$provider")({
  server: {
    handlers: {
      POST: ({ request, params }) => empfangeZahlungsmeldung(request, params.provider),
    },
  },
});
