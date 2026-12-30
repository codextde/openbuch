import { createFileRoute } from "@tanstack/react-router";
import { uploadAnfrage, uploadStandAnfrage } from "../../server/modules/api/index.ts";

/** Hochladen über einen Link des KI-Assistenten, ohne Anmeldung (/hochladen): GET fragt den Link ab, POST nimmt eine Datei an */
export const Route = createFileRoute("/api/beleg-upload")({
  server: { handlers: { GET: ({ request }) => uploadStandAnfrage(request), POST: ({ request }) => uploadAnfrage(request) } },
});
