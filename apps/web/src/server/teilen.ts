import { createHash } from "node:crypto";
import { verweisId } from "../lib/teil-upload-transfer.ts";
import { env } from "./env.ts";
import { MAX_DOCUMENT_SIZE } from "./grenzen.ts";
import { formDateien, teilAnhaengen, uploadBeginnen } from "./teil-upload.ts";

/** Nur die eigene Seite oder das Teilen-Menü des Systems (Sec-Fetch-Site: none), keine Formulare fremder Seiten */
export function vertrauteHerkunft(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const origin = request.headers.get("origin");
  return origin === null || origin === new URL(env().BETTER_AUTH_URL).origin;
}

/** Mit relativem Ziel: Hinter dem Reverse Proxy kennt request.url nur die interne Adresse der App, http://app:3000 */
export const seeOther = (path: string) => new Response(null, { status: 303, headers: { location: path } });

/** Mehr Dateien auf einmal nimmt das Teilen nicht an */
const MAX_DATEIEN = 20;

/**
 * Hebt geteilte Dateien als Uploads des Kontos auf, bis die Seite „Teilen“ weiß, wohin sie sollen; wer sie dort liegen lässt,
 * dem räumt sie der Scheduler nach einem Tag weg (teil-upload.ts). Zu große kommen nicht erst auf die Platte.
 */
export async function parkeGeteilte(userId: string, form: FormData): Promise<{ ids: string[]; zuGross: number }> {
  // Mehrere Dateien und große hat der Service Worker schon hochgeladen; im Formular stehen dafür leere Verweise
  const ids = form.getAll("files").flatMap((wert) => verweisId(wert) ?? []);
  const dateien = formDateien(form, "files").filter(({ size }) => size > 0);
  const passende = dateien.filter(({ size }) => size <= MAX_DOCUMENT_SIZE);
  for (const datei of passende.slice(0, Math.max(0, MAX_DATEIEN - ids.length))) {
    const bytes = new Uint8Array(await datei.arrayBuffer());
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const id = await uploadBeginnen(userId, { name: datei.name.slice(-255) || "Datei", type: datei.type, size: bytes.byteLength, sha256 });
    await teilAnhaengen(userId, id, { offset: 0, bytes, sha256 });
    ids.push(id);
  }
  return { ids: ids.slice(0, MAX_DATEIEN), zuGross: dateien.length - passende.length };
}
