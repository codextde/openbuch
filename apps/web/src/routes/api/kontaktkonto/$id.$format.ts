import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { KONTO_FORMATE, KONTO_SEITEN } from "../../../lib/konto-auswahl.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { zeitraumSchema } from "../../../server/functions/schemas.ts";
import { kontoDatei } from "../../../server/modules/auswertungen/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

const pfad = z.object({ id: z.uuid(), format: z.enum(KONTO_FORMATE) });
const abfrage = z.object({ seite: z.enum(KONTO_SEITEN), rechnung: z.uuid().optional() });

/** Konto eines Kontakts als Datei: /api/kontaktkonto/<kontakt>/pdf|csv|saldenbestaetigung?seite=kunde&von=…&bis=…, am Sammelkontakt mit &rechnung=… */
export const Route = createFileRoute("/api/kontaktkonto/$id/$format")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const suche = new URL(request.url).searchParams;
        const [ziel, wahl, zeitraum] = [
          pfad.safeParse(params),
          abfrage.safeParse(Object.fromEntries(suche)),
          zeitraumSchema.safeParse({ von: suche.get("von"), bis: suche.get("bis") }),
        ];
        if (!ziel.success || !wahl.success || !zeitraum.success) return new Response("Nicht gefunden", { status: 404 });
        const datei = await kontoDatei(ziel.data.id, wahl.data.seite, zeitraum.data, ziel.data.format, today(), wahl.data.rechnung);
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        if (datei.art === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, suche.has("download"));
      },
    },
  },
});
