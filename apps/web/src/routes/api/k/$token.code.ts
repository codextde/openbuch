import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { codeAnfordern, portalEingabe } from "../../../server/modules/kundenportal/index.ts";

/** Schickt einen Einmalcode an die Adresse, die am Kunden steht. Die Antwort ist für jeden Link gleich, auch für erfundene */
export const Route = createFileRoute("/api/k/$token/code")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const eingabe = await portalEingabe(request, z.object({}));
        if ("ablehnung" in eingabe) return eingabe.ablehnung;
        return (await codeAnfordern(request, params.token)) ? Response.json({ ok: true }) : Response.json({ fehler: "zu_viele" }, { status: 429 });
      },
    },
  },
});
