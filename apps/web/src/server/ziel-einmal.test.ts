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
});
