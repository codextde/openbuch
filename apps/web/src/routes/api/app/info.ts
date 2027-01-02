import { createFileRoute } from "@tanstack/react-router";
import { infoAnfrage } from "../../../server/modules/app/index.ts";

/** Ob es hier OpenBuch gibt und ob sich die App verbinden darf; ohne Anmeldung */
export const Route = createFileRoute("/api/app/info")({
  server: { handlers: { GET: ({ request }) => infoAnfrage(request) } },
});
