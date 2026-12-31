import { createHash } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { readBodyLimited } from "../../../server/body-limit.ts";
import { aktuelleFirma } from "../../../server/firmen/kontext.ts";
import { DocumentError, MAX_DOCUMENT_SIZE, uploadDocument } from "../../../server/modules/belege/index.ts";
import { schreibsperre } from "../../../server/nur-lesen.ts";
import { hatRecht } from "../../../server/rechte/konto.ts";
import { darf, sessionUser } from "../../../server/rollen.ts";
import { sniff } from "../../../server/storage.ts";

const text = (nachricht: string, status: number) => new Response(nachricht, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

const angabenSchema = z.object({
  id: z.uuid(),
  konto: z.string().min(1).max(100),
  firma: z.coerce.number().int().positive(),
  name: z.string().trim().min(1).max(200),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});

function dekodiert(wert: string | null): string {
  try {
    return decodeURIComponent(wert ?? "");
  } catch {
    return "";
  }
}

/**
 * Nimmt einen Beleg vom Scanner an (openbuch/scanner), auch später aus der Reihe auf dem Gerät. Der Scanner schickt ihn so
 * lange, bis er die ID kennt. Seine Kennung steht als externe Referenz am Beleg: Kommt er noch einmal, weil die Antwort
 * verloren ging, nennt die Route den vorhandenen, auch wenn dessen Seiten inzwischen geändert sind.
 */
export const Route = createFileRoute("/api/belege/scan")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const herkunft = request.headers.get("sec-fetch-site");
        if (herkunft && herkunft !== "same-origin") return text("Fremde Herkunft", 403);
        const user = await sessionUser(request.headers);
        if (!user) return text("Nicht angemeldet", 401);
        if (!darf(user.role, "inhaber") && !hatRecht(user, "belege")) return text("Dein Zugang darf keine Belege hochladen.", 403);
        const angaben = angabenSchema.safeParse({
          id: request.headers.get("x-scan-id"),
          konto: request.headers.get("x-scan-konto"),
          firma: request.headers.get("x-scan-firma"),
          name: dekodiert(request.headers.get("x-scan-name")),
          sha256: request.headers.get("x-scan-sha256"),
        });
        if (!angaben.success) return text("Angaben zum Scan fehlen.", 400);
        const { id, konto, firma, name, sha256 } = angaben.data;
        // Der Beleg bleibt auf dem Gerät, bis sich dieser Zugang wieder anmeldet
        if (konto !== user.id) return text("Diesen Scan hat ein anderer Zugang aufgenommen. Melde dich mit ihm an.", 401);
        if (firma !== aktuelleFirma().nr) return text("Dieser Scan gehört zu einer anderen Firma. Sichere das PDF und lade es dort hoch.", 409);
        const sperre = schreibsperre();
        if (sperre) return sperre;
        const bytes = await readBodyLimited(request, MAX_DOCUMENT_SIZE);
        if (!bytes) return text("Der Scan ist größer als 20 MB.", 413);
        // Unterwegs abgeschnitten oder verändert: 503, damit das Gerät ihn von selbst noch einmal schickt
        if (sha256 && createHash("sha256").update(bytes).digest("hex") !== sha256) return text("Der Scan kam unvollständig an.", 503);
        if (sniff(bytes)?.kind !== "pdf") return text("Der Scan ist kein PDF.", 422);
        try {
          const { id: beleg, duplicate } = await uploadDocument(
            user.id,
            { bytes, filename: name },
            {
              background: (work) => void work.catch((error) => console.error("Belegauslesung", error)),
              reference: { externalSource: "openbuch-scan", externalId: id },
            },
          );
          return Response.json({ id: beleg, duplicate });
        } catch (error) {
          if (error instanceof DocumentError) return text(error.message, 422);
          throw error;
        }
      },
    },
  },
});
