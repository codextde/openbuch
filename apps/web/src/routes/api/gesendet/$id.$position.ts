import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { gesendeteMail, loadGesendeteDatei } from "../../../server/modules/mail/index.ts";
import { hatRecht } from "../../../server/rechte/konto.ts";
import { requireUser } from "../../../server/rollen.ts";

const zielSchema = z.object({ id: z.uuid(), position: z.coerce.number().int().min(1).max(1000) });

/** Anhang einer gesendeten E-Mail, so wie er hinausging; „vertrieb“ sieht nur die zu Angeboten, Unterlagen am Kontakt nur, wer Kontakte sehen darf */
export const Route = createFileRoute("/api/gesendet/$id/$position")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "verkauf");
        if (user instanceof Response) return user;
        const ziel = zielSchema.safeParse(params);
        const mail = ziel.success ? await gesendeteMail(ziel.data.id) : null;
        const file = mail && ziel.success && (user.role !== "vertrieb" || mail.angebot) ? await loadGesendeteDatei(ziel.data.id, ziel.data.position) : null;
        if (!file || (file.herkunft === "unterlage" && !hatRecht(user, "kontakte", "lesen"))) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(await file.laden(), file, new URL(request.url).searchParams.has("download"));
      },
    },
  },
});
