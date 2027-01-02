import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ausgehend } from "./ausgehend.ts";

vi.mock("node:dns/promises", () => ({
  lookup: async () => [
    { address: "127.0.0.1", family: 4 },
    { address: "127.0.0.1", family: 4 },
  ],
}));

/* Ein Name mit zwei Adressen: Was DATEV, einer Bank oder einem Zahlungsdienst womöglich schon vorliegt, geht nicht an die zweite */
describe("abgerissene Anfrage an einen Namen mit zwei Adressen", () => {
  let server: Server;
  const angekommen: string[] = [];
  const adresse = () => `http://zwei.example:${(server.address() as AddressInfo).port}/`;

  beforeAll(async () => {
    server = createServer((request) => {
      request.resume();
      request.on("end", () => {
        angekommen.push(request.method!);
        request.socket.destroy();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));
  beforeEach(() => {
    angekommen.length = 0;
  });

  it("sendet Geschriebenes nur einmal, gelesen wird auch über die zweite Adresse", async () => {
    await expect(ausgehend(adresse(), { method: "POST", body: "Stapel", keepalive: false })).rejects.toThrow();
    expect(angekommen).toEqual(["POST"]);
    angekommen.length = 0;
    await expect(ausgehend(adresse(), { keepalive: false })).rejects.toThrow();
    expect(angekommen).toEqual(["GET", "GET"]);
  });

  it.each([
    ["POST", "ECONNRESET", 1],
    ["PUT", "", 1],
    ["PROPFIND", "ECONNRESET", 2],
    ["POST", "ECONNREFUSED", 2],
    // Gemessen mit Bun 1.5: Bei einem falschen Zertifikat kommt keine Anfrage an
    ["POST", "DEPTH_ZERO_SELF_SIGNED_CERT", 2],
    ["POST", "CERT_HAS_EXPIRED", 2],
    ["POST", "ERR_TLS_CERT_ALTNAME_INVALID", 2],
  ])("versucht bei %s und „%s“ %i Adressen", async (method, code, versuche) => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(Object.assign(new Error("abgebrochen"), { code }));
    await expect(ausgehend(adresse(), { method })).rejects.toThrow("abgebrochen");
    expect(fetch).toHaveBeenCalledTimes(versuche);
    fetch.mockRestore();
  });
});
