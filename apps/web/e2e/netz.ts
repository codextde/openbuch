import { createServer, request as weiter } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * `aus`: Kein Server antwortet. `scans-aus`: Nur Scans kommen nicht an. `antwort-verloren`: Der Server bekommt den Scan, der
 * Browser hört nichts mehr davon
 */
type Netz = "an" | "aus" | "scans-aus" | "antwort-verloren";

/** Netz zum Ausschalten, ein Proxy: `setOffline` und `route` gelten nicht für den Service Worker */
export async function netzSchalter() {
  // let: Der Test schaltet um
  let netz: Netz = "an";
  const proxy = createServer((anfrage, antwort) => {
    const ziel = new URL(anfrage.url ?? "/");
    const scan = ziel.pathname.endsWith("/api/belege/scan");
    if (netz === "aus" || (netz === "scans-aus" && scan)) return void antwort.destroy();
    const verschlucken = netz === "antwort-verloren" && scan;
    const weitergabe = weiter(
      { host: ziel.hostname, port: ziel.port, path: ziel.pathname + ziel.search, method: anfrage.method, headers: anfrage.headers },
      (zurueck) => {
        if (verschlucken) return void zurueck.resume().on("end", () => antwort.destroy());
        antwort.writeHead(zurueck.statusCode ?? 502, zurueck.headers);
        zurueck.pipe(antwort);
      },
    );
    weitergabe.on("error", () => antwort.destroy());
    anfrage.pipe(weitergabe);
  });
  await new Promise<void>((bereit) => proxy.listen(0, "127.0.0.1", bereit));
  return {
    // <-loopback>: Chromium nimmt localhost sonst am Proxy vorbei
    proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, bypass: "<-loopback>" },
    stelle(neu: Netz) {
      netz = neu;
    },
    schliessen: () => new Promise<void>((fertig) => proxy.close(() => fertig())),
  };
}
