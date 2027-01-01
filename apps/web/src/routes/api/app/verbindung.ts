import { createFileRoute } from "@tanstack/react-router";
import { trennenAnfrage, verbindungAnfrage } from "../../../server/modules/app/index.ts";

/** Die Verbindung der OpenBuch-App: ansehen und trennen, mit ihrem Token */
export const Route = createFileRoute("/api/app/verbindung")({
  server: { handlers: { GET: ({ request }) => verbindungAnfrage(request), DELETE: ({ request }) => trennenAnfrage(request) } },
});
