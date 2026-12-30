import { createFileRoute } from "@tanstack/react-router";
import { schreibsperre } from "../../server/nur-lesen.ts";
import { hatRecht } from "../../server/rechte/konto.ts";
import { darf, sessionUser } from "../../server/rollen.ts";
import { parkeGeteilte, seeOther, vertrauteHerkunft } from "../../server/teilen.ts";

/**
 * Ziel des Teilen-Menüs der installierten App (Web Share Target, siehe manifest.json). Ob daraus Belege werden oder Unterlagen
 * eines Kontakts, fragt danach die Seite „Teilen“. Apps, die das ältere Manifest noch kennen, teilen weiter an
 * /api/belege/teilen und legen gleich Belege an.
 */
export const Route = createFileRoute("/api/teilen")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!vertrauteHerkunft(request)) return new Response("Fremde Herkunft", { status: 403 });
        const user = await sessionUser(request.headers);
        if (!user) return seeOther("/login");
        if (!darf(user.role, "inhaber") && !hatRecht(user, "belege") && !hatRecht(user, "kontakte"))
          return new Response("Nur für den Inhaber", { status: 403 });
        const sperre = schreibsperre();
        if (sperre) return sperre;
        const { ids, zuGross } = await parkeGeteilte(user.id, await request.formData());
        const suche = new URLSearchParams({ datei: JSON.stringify(ids), ...(zuGross > 0 ? { zugross: String(zuGross) } : {}) });
        return seeOther(`/teilen?${suche}`);
      },
    },
  },
});
