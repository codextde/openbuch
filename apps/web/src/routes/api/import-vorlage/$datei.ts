import { CSV_IMPORT_KINDS, importVorlage } from "@haben/import";
import { createFileRoute } from "@tanstack/react-router";
import { csvResponse } from "../../../server/file-response.ts";
import { requireUser } from "../../../server/rollen.ts";

/** Tabelle zum Ausfüllen für den CSV-Import: /api/import-vorlage/kontakte.csv, mit Beispielzeilen kontakte-beispiel.csv */
export const Route = createFileRoute("/api/import-vorlage/$datei")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const [, art, beispiel] = /^([a-z]+)(-beispiel)?\.csv$/.exec(params.datei) ?? [];
        const kind = CSV_IMPORT_KINDS.find((k) => k === art);
        if (!kind) return new Response("Nicht gefunden", { status: 404 });
        return csvResponse(importVorlage(kind, Boolean(beispiel)), `openbuch-${params.datei}`);
      },
    },
  },
});
