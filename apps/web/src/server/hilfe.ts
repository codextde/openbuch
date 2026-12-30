import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

/*
 * Die Hilfe unter /hilfe/: docs/ als fertige Seiten, gebaut von website/openbuch/bauen.ts nach .output/hilfe. Ohne Anmeldung
 * erreichbar, denn sie ist in jeder Installation dieselbe und nennt nichts von dieser: keine Version, keine Firma.
 * Ausgeliefert wird nur, was im Verzeichnis des Builds steht; ein Pfad aus der Anfrage wird nie zum Dateipfad.
 */

export interface HilfeDatei {
  datei: string;
  typ: string;
  etag: string;
  /** Der Name trägt eine Prüfsumme des Inhalts */
  fest?: true;
}

export interface HilfeInhalt {
  /** SHA-256 der Skripte, die im HTML stehen */
  skripte: string[];
  dateien: Record<string, HilfeDatei>;
}

export const HILFE_PFAD = "/hilfe/";

/** Neben server/ in .output; ein vorab übersetztes Programm (HABEN_AOT) kennt seinen Ort nicht und startet in apps/web */
function hilfeOrdner(): string | undefined {
  const start = (globalThis as { __nitro_main__?: string }).__nitro_main__;
  const orte = [...(start?.startsWith("file:") ? [join(dirname(fileURLToPath(start)), "../hilfe")] : []), join(process.cwd(), ".output/hilfe")];
  return orte.find((ort) => existsSync(join(ort, "inhalt.json")));
}

/** Strenger als die App: nichts Fremdes, kein Formular, kein Rahmen. WebAssembly und eigene Stile braucht die Suche */
const richtlinie = (skripte: readonly string[]) =>
  [
    "default-src 'none'",
    `script-src 'self' 'wasm-unsafe-eval' ${skripte.map((summe) => `'sha256-${summe}'`).join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

const klartext = (text: string, status: number) =>
  new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export function hilfeAusliefern(ordner: string | undefined): (request: Request) => Promise<Response> {
  if (!ordner) return async () => klartext("Diese Installation enthält keine Hilfe. Sie entsteht mit „bun run build“.", 404);
  const { skripte, dateien } = JSON.parse(readFileSync(join(ordner, "inhalt.json"), "utf8")) as HilfeInhalt;
  const csp = richtlinie(skripte);

  return async (request) => {
    const { pathname } = new URL(request.url);
    // Die Seiten verlinken einander relativ, also nur mit / am Ende
    if (pathname === "/hilfe") return new Response(null, { status: 308, headers: { Location: HILFE_PFAD, "Cache-Control": "no-cache" } });
    const pfad = pathname.slice(HILFE_PFAD.length) || "index.html";
    const gefunden = Object.hasOwn(dateien, pfad);
    const datei = dateien[gefunden ? pfad : "404.html"];
    if (!datei) return klartext("Nicht gefunden", 404);

    const headers = new Headers({
      "Content-Type": datei.typ,
      "Cache-Control": datei.fest ? "public, max-age=31536000, immutable" : "no-cache",
      ETag: `W/"${datei.etag}"`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
    });
    if (datei.typ.startsWith("text/html")) headers.set("Content-Security-Policy", csp);
    const gepackt = datei.datei.endsWith(".gz");
    if (gepackt) headers.set("Vary", "Accept-Encoding");
    if (gefunden && request.headers.get("if-none-match") === headers.get("ETag")) return new Response(null, { status: 304, headers });

    const inhalt = await readFile(join(ordner, datei.datei));
    const status = gefunden ? 200 : 404;
    if (gepackt && /\bgzip\b/.test(request.headers.get("accept-encoding") ?? "")) {
      headers.set("Content-Encoding", "gzip");
      return new Response(inhalt, { status, headers });
    }
    return new Response(gepackt ? gunzipSync(inhalt) : inhalt, { status, headers });
  };
}

// let: Das Verzeichnis kommt einmal vom Datenträger, beim ersten Aufruf der Hilfe
let ausliefern: ((request: Request) => Promise<Response>) | null = null;

export function hilfeAntwort(request: Request): Promise<Response> {
  ausliefern ??= hilfeAusliefern(hilfeOrdner());
  return ausliefern(request);
}
