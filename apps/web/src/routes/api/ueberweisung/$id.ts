import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { hatRecht } from "../../../server/rechte/konto.ts";
import { istLohnUeberweisung } from "../../../server/rechte/lohn-ueberweisung.ts";
import { requireUser } from "../../../server/rollen.ts";
import { xmlDownloadResponse } from "../../../server/file-response.ts";
import { sepaTransferFile } from "../../../server/modules/bank/index.ts";

/** Erzeugte SEPA-Überweisung (pain.001) zum Hochladen ins Online-Banking: /api/ueberweisung/<id> */
export const Route = createFileRoute("/api/ueberweisung/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        if (id.success && !hatRecht(user, "lohn", "lesen") && (await istLohnUeberweisung(id.data))) return new Response("Nicht gefunden", { status: 404 });
        const file = id.success ? await sepaTransferFile(id.data) : null;
        if (!file) return new Response("Nicht gefunden", { status: 404 });
        if (file.gesendet) {
          return new Response("Diese Überweisungen hat OpenBuch an die Bank gesendet. Lädst du die Datei zusätzlich hoch, geht das Geld doppelt raus.", {
            status: 409,
          });
        }
        return xmlDownloadResponse(file.xml, file.filename);
      },
    },
  },
});
