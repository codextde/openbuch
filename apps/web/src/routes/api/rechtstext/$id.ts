import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { rechtstext, rechtstextDatei } from "../../../server/modules/kundenportal/index.ts";
import { loadCompany } from "../../../server/modules/stammdaten/index.ts";
import { requireUser } from "../../../server/rollen.ts";

/** Eine Fassung der AGB oder Widerrufsbelehrung als PDF, wie sie der Kunde bekommt */
export const Route = createFileRoute("/api/rechtstext/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const row = id.success ? await rechtstext(id.data) : null;
        if (!row) return new Response("Nicht gefunden", { status: 404 });
        const datei = await rechtstextDatei(row, (await loadCompany()).name);
        return fileResponse(datei.bytes, datei, new URL(request.url).searchParams.has("download"));
      },
    },
  },
});
