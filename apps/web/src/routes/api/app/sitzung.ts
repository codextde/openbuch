import { createFileRoute } from "@tanstack/react-router";
import { sitzungAnfrage } from "../../../server/modules/app/index.ts";

/** Meldet die Web-Ansicht der OpenBuch-App an, mit ihrem Token */
export const Route = createFileRoute("/api/app/sitzung")({
  server: { handlers: { POST: ({ request }) => sitzungAnfrage(request) } },
});
