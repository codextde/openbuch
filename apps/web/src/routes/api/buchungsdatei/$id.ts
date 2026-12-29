import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { buchungDateiLaden } from "../../../server/modules/buchhaltung/index.ts";

/** Datei zu einer Buchung von Hand */
export const Route = createFileRoute("/api/buchungsdatei/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ params }) => {
        const id = z.uuid().safeParse(params.id);
        const datei = id.success ? await buchungDateiLaden(id.data) : null;
        return datei ? fileResponse(datei.bytes, datei, false) : new Response("Nicht gefunden", { status: 404 });
      }),
    },
  },
});
