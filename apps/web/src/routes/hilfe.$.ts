import { createFileRoute } from "@tanstack/react-router";
import { hilfeAntwort } from "../server/hilfe.ts";

// Ohne Anmeldung: Die Hilfe ist in jeder Installation dieselbe (server/hilfe.ts)
export const Route = createFileRoute("/hilfe/$")({
  server: { handlers: { GET: ({ request }) => hilfeAntwort(request) } },
});
