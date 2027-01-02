import { createFileRoute } from "@tanstack/react-router";
import { kennzahlenAnfrage } from "../../../server/modules/app/index.ts";

/** Zahlen der Übersicht für die OpenBuch-App, mit ihrem Token */
export const Route = createFileRoute("/api/app/kennzahlen")({
  server: { handlers: { GET: ({ request }) => kennzahlenAnfrage(request) } },
});
