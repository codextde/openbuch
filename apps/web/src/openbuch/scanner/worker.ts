import { pfadAus } from "../firmen/pfad-aus.ts";
import { reiheAufDemGeraet } from "./ablage.ts";
import { leereReihe, SYNC } from "./senden.ts";

/*
 * Teil des Service Workers für „Ohne Netz scannen“, nur auf Geräten, die es eingeschaltet haben: Die Seite registriert dann
 * /sw.js?scanner=1 (einstellung.ts). Er hält die Seite des Scanners vor (Programm, Stile, Schrift; nie Daten der Firma),
 * zeigt sie, wenn der Server nicht antwortet, und schickt wartende Belege, sobald das Netz zurück ist, auch ohne offene App.
 */

/** Setzt der Build ein (vite.config.ts); im Entwicklungsserver leer, dort gibt es die Seite ohne Netz nicht */
declare const __SCANNER__: { stand: string; skript: string; stile: string[]; dateien: string[] };

const SEITE = "/belege/scannen";
const VORRAT = "openbuch-scanner-";
/** So lange darf der Server für die Seite des Scanners brauchen; bei schlechtem Netz ist sie sonst nie da */
const GEDULD_MS = 5000;

interface SyncEvent extends ExtendableEvent {
  tag: string;
}
type Regel = { condition: { urlPattern?: string; requestMode?: string }; source: "fetch-event" };
type MitRouten = ExtendableEvent & { addRoutes(regeln: Regel[]): Promise<void> };

function seiteOhneNetz(): Response {
  const stile = __SCANNER__.stile.map((pfad) => `<link rel="stylesheet" href="${pfad}">`).join("");
  return new Response(
    `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#000000"><title>Beleg scannen</title>${stile}</head><body><div id="scanner"></div><script src="${__SCANNER__.skript}"></script></body></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        "permissions-policy": "camera=(self), microphone=(), geolocation=()",
      },
    },
  );
}

const zuSpaet = () => new Promise<never>((_ok, fehler) => setTimeout(() => fehler(new Error("Der Server braucht zu lange.")), GEDULD_MS));

/** Adresse einer Seite ohne den Anfang der Firma */
const ohneFirma = ({ pathname }: URL): string => pathname.slice(pfadAus(pathname).length);

async function seitenaufruf(request: Request): Promise<Response> {
  const scanner = ohneFirma(new URL(request.url)) === SEITE;
  try {
    const antwort = await (scanner ? Promise.race([fetch(request), zuSpaet()]) : fetch(request));
    // Der Proxy läuft, die App dahinter nicht: Scannen geht trotzdem
    return scanner && [502, 503, 504].includes(antwort.status) ? seiteOhneNetz() : antwort;
  } catch {
    return seiteOhneNetz();
  }
}

/** Vor den Regeln des Teilen-Ziels anmelden (share-worker.ts): Bei statischen Routen gilt die erste passende */
export function scannerBedienen(worker: ServiceWorkerGlobalScope): void {
  if (!new URL(worker.location.href).searchParams.has("scanner") || !__SCANNER__.stand) return;
  const dateien = [__SCANNER__.skript, ...__SCANNER__.stile, ...__SCANNER__.dateien];
  const vorrat = VORRAT + __SCANNER__.stand;

  worker.addEventListener("install", (event) => {
    if ("addRoutes" in event) {
      const regeln: Regel[] = dateien.map((urlPattern) => ({ condition: { urlPattern }, source: "fetch-event" }));
      void (event as MitRouten).addRoutes([...regeln, { condition: { requestMode: "navigate" }, source: "fetch-event" }]);
    }
    // Scheitert eine Datei, scheitert die Installation, und der Browser versucht es beim nächsten Besuch neu
    event.waitUntil(caches.open(vorrat).then((cache) => cache.addAll(dateien.map((pfad) => new Request(pfad, { cache: "reload" })))));
  });

  worker.addEventListener("activate", (event) => {
    event.waitUntil(caches.keys().then((namen) => Promise.all(namen.filter((n) => n.startsWith(VORRAT) && n !== vorrat).map((n) => caches.delete(n)))));
  });

  worker.addEventListener("fetch", (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== worker.location.origin) return;
    if (dateien.includes(url.pathname)) event.respondWith(caches.match(url.pathname, { cacheName: vorrat }).then((da) => da ?? fetch(request)));
    else if (request.mode === "navigate" && !ohneFirma(url).startsWith("/api/")) event.respondWith(seitenaufruf(request));
  });

  // Background Sync (bisher Chromium): Ein Fehler hier heißt für den Browser, es später noch einmal zu versuchen
  worker.addEventListener("sync", (event) => {
    const { tag } = event as SyncEvent;
    if (tag !== SYNC) return;
    (event as SyncEvent).waitUntil(
      leereReihe(reiheAufDemGeraet).then(({ halt }) => {
        if (halt === "netz") throw new Error("Noch keine Verbindung");
      }),
    );
  });
}
