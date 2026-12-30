import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { bankwechselBrief } from "../../../server/modules/bank/index.ts";
import { today } from "../../../server/today.ts";

const suche = z.object({ konto: z.uuid(), partner: z.string().min(1).max(200) });

/** Brief mit der neuen IBAN an einen Zahlungspartner */
export const Route = createFileRoute("/api/bank/wechsel-brief")({
  server: {
    handlers: {
      GET: lesend(async ({ request }) => {
        const angaben = suche.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        const brief = angaben.success ? await bankwechselBrief(angaben.data.konto, angaben.data.partner, today()) : null;
        if (!brief) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(brief.pdf, { mimeType: "application/pdf", filename: brief.filename }, true);
      }),
    },
  },
});
