import { schreibsperre } from "../../../server/nur-lesen.ts";
import { createFileRoute } from "@tanstack/react-router";
import { DocumentError, MAX_DOCUMENT_SIZE, uploadDocument } from "../../../server/modules/belege/index.ts";
import { hatRecht } from "../../../server/rechte/konto.ts";
import { darf, sessionUser } from "../../../server/rollen.ts";
import { seeOther, vertrauteHerkunft } from "../../../server/teilen.ts";
import { type FormDatei, formDateien, uploadsEntfernen, verweiseAufloesen } from "../../../server/teil-upload.ts";

/** Legt die Datei als Beleg an und gibt seine ID zurück; ohne ID, wenn die Datei kein Beleg sein kann */
async function belegAnlegen(userId: string, file: FormDatei): Promise<string | undefined> {
  // Zu große Dateien gar nicht erst einlesen
  if (file.size > MAX_DOCUMENT_SIZE) return undefined;
  try {
    const result = await uploadDocument(
      userId,
      { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name },
      { background: (work) => void work.catch((error) => console.error("Belegauslesung", error)) },
    );
    return result.id;
  } catch (error) {
    if (!(error instanceof DocumentError)) throw error;
    return undefined;
  }
}

/** Früheres Ziel des Teilen-Menüs, bis die App das neue Manifest kennt (routes/api/teilen.ts): legt gleich Belege an */
export const Route = createFileRoute("/api/belege/teilen")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!vertrauteHerkunft(request)) return new Response("Fremde Herkunft", { status: 403 });
        const user = await sessionUser(request.headers);
        if (!user) return seeOther("/login");
        if (!darf(user.role, "inhaber") && !hatRecht(user, "belege")) return new Response("Nur für den Inhaber", { status: 403 });
        const sperre = schreibsperre();
        if (sperre) return sperre;
        const form = await request.formData();
        const uploads = await verweiseAufloesen(user.id, form);
        try {
          // Mehrere liest erst belegAnlegen, eine nach der anderen (formDateien)
          const files = formDateien(form, "files").slice(0, 20);
          const ids: (string | undefined)[] = [];
          for (const file of files) ids.push(await belegAnlegen(user.id, file));
          const last = ids.findLast(Boolean);
          const target = files.length === 1 && last ? `/belege/${last}` : "/belege";
          return seeOther(target);
        } finally {
          await uploadsEntfernen(uploads);
        }
      },
    },
  },
});
