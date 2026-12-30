import { createFileRoute } from "@tanstack/react-router";
import { csvResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { ossAufzeichnungen } from "../../../server/modules/oss/index.ts";

/** Aufzeichnungen je Umsatz eines Jahres (§ 22 Abs. 1 Satz 4 UStG) als CSV */
export const Route = createFileRoute("/api/oss/aufzeichnungen/$jahr")({
  server: {
    handlers: {
      GET: lesend<"jahr">(async ({ params }) => {
        if (!/^20\d\d$/.test(params.jahr)) return new Response("Nicht gefunden", { status: 404 });
        const { inhalt, filename } = await ossAufzeichnungen(Number(params.jahr));
        return csvResponse(inhalt, filename);
      }),
    },
  },
});
