import { ossQuartalAus } from "@haben/core";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { UserError } from "../../../server/errors.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { ossDatei } from "../../../server/modules/oss/index.ts";
import { today } from "../../../server/today.ts";

/** Meldung eines Quartals als Datei: `datei` für den Import im BZStOnline-Portal, `csv` und `pdf` zum Lesen und Ablegen */
export const Route = createFileRoute("/api/oss/$quartal/$format")({
  server: {
    handlers: {
      GET: lesend<"quartal" | "format">(async ({ params }) => {
        const quartal = ossQuartalAus(params.quartal);
        const format = z.enum(["datei", "csv", "pdf"]).safeParse(params.format);
        if (!quartal || !format.success) return new Response("Nicht gefunden", { status: 404 });
        try {
          const datei = await ossDatei(quartal, format.data, today());
          if (!datei) return new Response("Nicht gefunden", { status: 404 });
          if (typeof datei.inhalt === "string") return csvResponse(datei.inhalt, datei.filename);
          return fileResponse(datei.inhalt, { mimeType: "application/pdf", filename: datei.filename }, true);
        } catch (error) {
          if (error instanceof UserError) return new Response(error.message, { status: 409 });
          throw error;
        }
      }),
    },
  },
});
