import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { kassenbonDatei } from "../../../server/modules/ladenkasse/index.ts";

/** Beleg der Ladenkasse als PDF, 80 mm breit */
export const Route = createFileRoute("/api/ladenkasse/beleg/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ params, request }) => {
        if (!z.uuid().safeParse(params.id).success) return new Response("Diesen Beleg gibt es nicht.", { status: 404 });
        const datei = await kassenbonDatei(params.id);
        return fileResponse(datei.bytes, datei, new URL(request.url).searchParams.has("download"));
      }),
    },
  },
});
