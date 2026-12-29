import { createFileRoute } from "@tanstack/react-router";
import { artikelSuche } from "../../../lib/artikel-liste.ts";
import { csvResponse } from "../../../server/file-response.ts";
import { artikelDatei } from "../../../server/modules/stammdaten/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Artikel als CSV-Datei mit den Filtern der Seite und den Spalten des CSV-Imports, damit man Preise in einer Tabelle ändern kann */
export const Route = createFileRoute("/api/artikel/csv")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const { archiv, ...rest } = Object.fromEntries(new URL(request.url).searchParams);
        const suche = artikelSuche.safeParse({ ...rest, ...(archiv === "true" ? { archiv: true } : {}) });
        if (!suche.success) return new Response("Filter nicht möglich", { status: 400 });
        const { csv, filename } = await artikelDatei(suche.data, today());
        return csvResponse(csv, filename);
      },
    },
  },
});
