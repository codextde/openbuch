import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ausgehend, imEigenenNetz } from "./ausgehend.ts";
import { shopClientVon } from "./modules/zahlungsdienstleister/shop-zugang.ts";

describe("Anfragen an Webshops und WebDAV-Ordner", () => {
  const anfragen: IncomingMessage[] = [];
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createServer((anfrage, antwort) => {
      anfragen.push(anfrage);
      antwort.writeHead(302, { location: "/woanders" }).end();
    });
    await new Promise<void>((fertig) => server.listen(0, "127.0.0.1", fertig));
    ({ port } = server.address() as AddressInfo);
  });
  afterAll(() => server.close());
  beforeEach(() => {
    anfragen.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("gehen mit dem Namen an die geprüfte Adresse und folgen keiner Weiterleitung", async () => {
    const antwort = await ausgehend(`http://localhost:${port}/dav/`, { method: "PROPFIND", headers: { Depth: "1" }, body: "<x/>" });
    expect(antwort.status).toBe(302);
    expect(anfragen.map(({ method, url, headers }) => [method, url, headers.host, headers.depth])).toEqual([["PROPFIND", "/dav/", `localhost:${port}`, "1"]]);
    await expect(ausgehend("http://169.254.169.254/latest/meta-data/")).rejects.toThrow("Gesperrte Adresse");
  });

  // Der Shop wird mit Pausen mehrmals gefragt
  it("erreichen das eigene Netz nicht, wenn die Instanz nur öffentliche Ziele erlaubt", { timeout: 20_000 }, async () => {
    expect(await imEigenenNetz("127.0.0.1")).toBe(true);
    expect(await imEigenenNetz("192.168.1.20")).toBe(true);
    expect(await imEigenenNetz("93.184.215.14")).toBe(false);
    vi.stubEnv("HABEN_NUR_OEFFENTLICHE_ZIELE", "true");
    await expect(ausgehend(`http://127.0.0.1:${port}/`)).rejects.toThrow("nur öffentliche Ziele");
    expect(await imEigenenNetz("127.0.0.1")).toBe(false);
    const shop = shopClientVon({ art: "woocommerce", adresse: `https://localhost:${port}`, schluessel: "ck_test", geheimnis: "cs_test" });
    await expect(shop.pruefen()).rejects.toThrow("Der Shop ist nicht erreichbar");
    expect(anfragen).toEqual([]);
  });
});
