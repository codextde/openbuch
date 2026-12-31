import { createFileRoute } from "@tanstack/react-router";
import { fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { bankschreibenPdf, bankschreibenSchema } from "../../../server/modules/bank/index.ts";
import { today } from "../../../server/today.ts";

/** Zahlungsnachweis oder Schreiben an die Bank zu einem Umsatz als PDF: /api/bankschreiben/<Umsatz>?art=rueckruf */
export const Route = createFileRoute("/api/bankschreiben/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ request, params }) => {
        const wahl = bankschreibenSchema.safeParse({ id: params.id, art: new URL(request.url).searchParams.get("art") });
        const datei = wahl.success && (await bankschreibenPdf(wahl.data, today()));
        if (!datei) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      }),
    },
  },
});
