import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { loadPortalSettings, portalOrigin } from "../../../server/modules/kundenlinks/index.ts";
import { freigabeCookies, linkOeffnen, portalEingabe } from "../../../server/modules/kundenportal/index.ts";

const STATUS = { falsch: 403, abgelaufen: 410, zu_viele: 429 } as const;

/** Öffnet einen Kundenlink mit Postleitzahl oder Einmalcode; danach trägt der Browser ein Cookie nur für diesen Link */
export const Route = createFileRoute("/api/k/$token/oeffnen")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const eingabe = await portalEingabe(request, z.object({ eingabe: z.string().trim().min(1).max(40) }));
        if ("ablehnung" in eingabe) return eingabe.ablehnung;
        const ergebnis = await linkOeffnen(request, params.token, eingabe.daten.eingabe);
        if (ergebnis.art !== "offen") return Response.json({ fehler: ergebnis.art }, { status: STATUS[ergebnis.art] });
        const antwort = Response.json({ ok: true });
        const sicher = portalOrigin(await loadPortalSettings()).startsWith("https:");
        for (const cookie of freigabeCookies(params.token, sicher)) antwort.headers.append("Set-Cookie", cookie);
        return antwort;
      },
    },
  },
});
