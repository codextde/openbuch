import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { ladeTagesabschluss, tagesabschlussDatei } from "../../../server/modules/ladenkasse/index.ts";
import { hatRecht } from "../../../server/rechte/konto.ts";

/** Tagesabschluss der Ladenkasse als PDF, 80 mm breit wie die Belege */
export const Route = createFileRoute("/api/ladenkasse/abschluss/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ params, request }, user) => {
        const id = z.uuid().safeParse(params.id).data;
        const abschluss = id && (await ladeTagesabschluss(id, hatRecht(user, "kasse", "lesen") ? undefined : user.id));
        if (!abschluss) return new Response("Diesen Abschluss gibt es nicht.", { status: 404 });
        const datei = await tagesabschlussDatei(abschluss);
        return fileResponse(datei.bytes, datei, new URL(request.url).searchParams.has("download"));
      }),
    },
  },
});
