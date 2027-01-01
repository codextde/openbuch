import { createFileRoute } from "@tanstack/react-router";
import { protokollDatei, umgebungSchema } from "../../../../server/modules/kanzleiversand/index.ts";
import { requireUser } from "../../../../server/rollen.ts";

/** Technisches Protokoll der Anfragen an DATEV aus den letzten 30 Tagen, ohne Clientschlüssel und Tokens */
export const Route = createFileRoute("/api/kanzlei/datev/protokoll/$umgebung")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const umgebung = umgebungSchema.safeParse(params.umgebung);
        if (!umgebung.success) return new Response("Ungültige Umgebung", { status: 400 });
        return new Response(await protokollDatei(umgebung.data), {
          headers: {
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "Content-Disposition": `attachment; filename="DATEV-Protokoll-${umgebung.data}.jsonl"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      },
    },
  },
});
