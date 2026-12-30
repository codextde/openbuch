import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { umsatzDateiSuche } from "../../../lib/umsatz-datei.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { listAccounts, umsatzDatei } from "../../../server/modules/bank/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Gefilterte Umsatzliste der Bankseite als CSV oder Excel, ohne ihre Grenze von 500 */
export const Route = createFileRoute("/api/umsaetze/$format")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const format = z.enum(["csv", "xlsx"]).safeParse(params.format);
        const abfrage = umsatzDateiSuche.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!format.success || !abfrage.success) return new Response("Nicht gefunden", { status: 404 });
        const { konto, filter, suche, von, bis, bewegung, dublette, ohneauszug, sort, dir } = abfrage.data;
        const konten = (await listAccounts()).filter((k) => konto === "alle" || k.id === konto);
        if (konten.length === 0) return new Response("Nicht gefunden", { status: 404 });
        const datei = await umsatzDatei(
          format.data,
          {
            konten,
            filter,
            suche: { text: suche ?? "", von, bis, richtung: bewegung, dublette: Boolean(dublette), ohneAuszug: Boolean(ohneauszug) },
            sortierung: { feld: sort ?? "datum", richtung: dir ?? "ab" },
          },
          today(),
        );
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.xlsx, { mimeType: "application/octet-stream", filename: datei.filename }, true);
      },
    },
  },
});
