import { createFileRoute } from "@tanstack/react-router";
import { handlePreflight, handleRevoke } from "../../../server/modules/mcp/index.ts";

/** Eine App trennt ihre Verbindung (RFC 7009); sie meldet sich selbst an, ohne Sitzungscookie */
export const Route = createFileRoute("/api/oauth/revoke")({
  server: {
    handlers: {
      POST: ({ request }) => handleRevoke(request),
      OPTIONS: () => handlePreflight(),
    },
  },
});
