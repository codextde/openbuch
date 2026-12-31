/// <reference lib="webworker" />
import { grosseDateienAuslagern } from "./lib/teil-upload-transfer.ts";
import { scannerBedienen } from "./openbuch/scanner/worker.ts";

/*
 * Service Worker der App, gebaut als /sw.js (Plugin in vite.config.ts). Er speichert bewusst nichts zwischen:
 * Buchhaltungsdaten bleiben auf dem Server. Gebraucht wird er fürs Installieren als App, für das Teilen-Ziel der
 * installierten App, das große Dateien vor dem Absenden in Teilen hochlädt (#1301), und für Mitteilungen auf dem Gerät.
 * „Ohne Netz scannen“ ist je Gerät eingeschaltet und steht in openbuch/scanner/worker.ts.
 */

const worker = self as unknown as ServiceWorkerGlobalScope;
/** Das Ziel aus dem Manifest und das frühere, das eine schon installierte App noch kennen kann */
const TEILEN = ["/api/teilen", "/api/belege/teilen"];
/** Mit mehreren Firmen steht deren Anfang davor; Teil-Uploads gehen dann in dieselbe */
const FIRMA = /^\/f\/[a-z0-9-]+(?=\/)/;
const firmaVon = (pfad: string): string => FIRMA.exec(pfad)?.[0] ?? "";
scannerBedienen(worker);

/** Static Routing API (Service Workers, „addRoutes(rules)“); lib.webworker von TypeScript kennt sie noch nicht */
interface RouterCondition {
  urlPattern?: string;
  requestMethod?: string;
  not?: RouterCondition;
}
type MitRouten = ExtendableEvent & { addRoutes(rules: { condition: RouterCondition; source: "fetch-event" | "network" }[]): Promise<void> };

/*
 * Einen fetch-Handler gibt es nur mit statischen Routen (bisher Chromium), die ihn allein fürs Teilen wecken. Ohne sie
 * weckte ein Handler den Worker vor jeder Anfrage jedes Tabs, und ein Fehler darin träfe alle. Andere Browser haben kein
 * Teilen-Ziel und bleiben ohne Handler: Chrome verlangt ihn fürs Installieren nicht mehr. Geprüft wird beim ersten
 * Ausführen des Skripts, denn nur dort angemeldete Handler zählen, und addRoutes lehnt „fetch-event“ ohne Handler ab
 * (Spezifikation Service Workers, „addRoutes(rules)“ und „Should Skip Event“).
 */
const installEvent = (worker as unknown as { InstallEvent?: { prototype: object } }).InstallEvent;
const statischeRouten = installEvent !== undefined && "addRoutes" in installEvent.prototype;

worker.addEventListener("install", (event) => {
  void worker.skipWaiting();
  if (!statischeRouten) return;
  const teilen: RouterCondition[] = TEILEN.flatMap((ziel) => [ziel, `/f/:firma${ziel}`]).map((urlPattern) => ({ urlPattern, requestMethod: "POST" }));
  // Es gilt die erste passende Regel („Get Router Source“); eine leere Bedingung lehnt der Browser ab („Verify Router
  // Condition“), daher „alles andere“ über not. Den Pfad löst er gegen die URL von /sw.js auf („Parse URL Pattern“).
  // Lehnt ein älteres Chromium die Regeln ab, scheitert nur addRoutes, nicht die Installation; dann weckt jede Anfrage
  // den Handler, und er reicht alles außer dem Teilen unverändert durch.
  void (event as MitRouten).addRoutes([
    ...teilen.map((condition) => ({ condition, source: "fetch-event" as const })),
    { condition: { not: teilen[0]! }, source: "network" },
  ]);
});
worker.addEventListener("activate", (event) => event.waitUntil(worker.clients.claim()));
if (statischeRouten) worker.addEventListener("fetch", teilenHochladen);

/** Lädt große Dateien aus dem Teilen-Menü vorab in Teilen hoch und schickt das Formular mit Verweisen ab */
function teilenHochladen(event: FetchEvent) {
  const request = event.request;
  const url = new URL(request.url);
  const anfang = firmaVon(url.pathname);
  if (request.method !== "POST" || url.origin !== worker.location.origin || !TEILEN.includes(url.pathname.slice(anfang.length))) return;
  // Keine Formulare fremder Seiten übernehmen; der Server prüft die Herkunft ebenfalls
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return;
  if (!site && request.headers.has("origin") && request.headers.get("origin") !== url.origin) return;
  event.respondWith(
    (async () => {
      const form = await request.formData();
      await grosseDateienAuslagern(form, (ziel, init) => fetch(anfang + String(ziel), init));
      const headers = new Headers(request.headers);
      // fetch setzt die Boundary des neuen Formulars selbst
      headers.delete("content-type");
      headers.delete("content-length");
      return fetch(new Request(request, { headers, body: form }));
    })().catch((error: unknown) => {
      if (error instanceof Error && "status" in error && error.status === 401) return Response.redirect(new URL(`${anfang}/login`, url), 303);
      return new Response(error instanceof Error ? error.message : "Hochladen fehlgeschlagen.", { status: 400 });
    }),
  );
}

/** Wie der Server sie verschlüsselt schickt (server/modules/benachrichtigung/push.ts) */
interface Mitteilung {
  titel: string;
  text: string;
  pfad: string;
}

worker.addEventListener("push", (event) => {
  const { titel, text, pfad } = (event.data?.json() ?? { titel: "OpenBuch", text: "", pfad: "/benachrichtigungen" }) as Mitteilung;
  event.waitUntil(worker.registration.showNotification(titel, { body: text, icon: "/icon-192.png", badge: "/icon-192.png", lang: "de", data: pfad }));
});

worker.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const ziel = new URL(String(event.notification.data), worker.location.origin);
  // Nur eigene Seiten, auch wenn einmal etwas anderes in der Mitteilung stünde
  const url = ziel.origin === worker.location.origin ? ziel.href : worker.location.origin;
  event.waitUntil(
    worker.clients.matchAll({ type: "window" }).then(async (fenster) => {
      // Ein Tab bleibt in seiner Firma
      const offen = fenster.find((tab) => firmaVon(new URL(tab.url).pathname) === firmaVon(new URL(url).pathname));
      if (!offen) return worker.clients.openWindow(url);
      await offen.focus();
      return offen.navigate(url);
    }),
  );
});
