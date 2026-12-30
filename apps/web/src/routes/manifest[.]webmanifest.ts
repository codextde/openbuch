import { createFileRoute } from "@tanstack/react-router";
import { betreiberVerzeichnis } from "../server/betreiber-verzeichnis.ts";
import { aktuelleFirma, firmenPfad } from "../server/firmen/kontext.ts";
import { manifest } from "../server/manifest.ts";
import { sessionUser } from "../server/rollen.ts";

export const Route = createFileRoute("/manifest.webmanifest")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const darfHinein = firmenPfad() !== "" && (await sessionUser(request.headers)) !== null;
        return manifest(betreiberVerzeichnis().marke, darfHinein ? aktuelleFirma().name : null);
      },
    },
  },
});
