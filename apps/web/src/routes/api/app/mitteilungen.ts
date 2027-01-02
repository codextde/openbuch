import { createFileRoute } from "@tanstack/react-router";
import { mitteilungenAnfrage } from "../../../server/modules/app/index.ts";

/** Mitteilungen für die OpenBuch-App, mit ihrem Token */
export const Route = createFileRoute("/api/app/mitteilungen")({
  server: { handlers: { GET: ({ request }) => mitteilungenAnfrage(request) } },
});
