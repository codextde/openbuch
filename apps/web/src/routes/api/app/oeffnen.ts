import { createFileRoute } from "@tanstack/react-router";
import { oeffnenAnfrage } from "../../../server/modules/app/index.ts";

/** Einmaladresse aus /api/app/sitzung: setzt den Sitzungscookie und führt zur gewünschten Seite */
export const Route = createFileRoute("/api/app/oeffnen")({
  server: { handlers: { GET: ({ request }) => oeffnenAnfrage(request) } },
});
