import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { HINWEIS_HEADER, hinweisHeader } from "../../../lib/download.ts";
import { fileResponse, zipResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { toReadableStream } from "../../../server/modules/archiv/index.ts";
import { beitragsabrechnungDatei, dlsLohnZip, LohnpruefungError, rentenversicherungZip } from "../../../server/modules/lohnpruefung/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

async function antwort(jahr: number, datei: "finanzamt" | "rentenversicherung" | "beitragsabrechnung") {
  if (datei === "beitragsabrechnung") {
    const { pdf, filename } = await beitragsabrechnungDatei(jahr, today());
    return fileResponse(pdf, { mimeType: "application/pdf", filename }, true);
  }
  const zip = datei === "finanzamt" ? await dlsLohnZip(jahr, new Date()) : await rentenversicherungZip(jahr, today(), new Date());
  const response = zipResponse(toReadableStream(zip.strom), zip.filename);
  if (zip.hinweise.length > 0) response.headers.set(HINWEIS_HEADER, hinweisHeader(zip.hinweise));
  return response;
}

/** Dateien für die Prüfer: /api/lohn/pruefung/<Jahr>/finanzamt, /rentenversicherung und /beitragsabrechnung */
export const Route = createFileRoute("/api/lohn/pruefung/$jahr/$datei")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const jahr = z.coerce.number().pipe(yearSchema).safeParse(params.jahr);
        const datei = z.enum(["finanzamt", "rentenversicherung", "beitragsabrechnung"]).safeParse(params.datei);
        if (!jahr.success || !datei.success) return new Response("Nicht gefunden", { status: 404 });
        try {
          return await antwort(jahr.data, datei.data);
        } catch (error) {
          if (error instanceof LohnpruefungError) return new Response(error.message, { status: 400 });
          throw error;
        }
      },
    },
  },
});
