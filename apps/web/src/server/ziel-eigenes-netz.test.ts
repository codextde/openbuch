import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAnZiel, zielAufloesen } from "./ziel.ts";

/* Webhooks eines Tokens ohne das Recht webhooks:intern erreichen nur öffentliche Adressen, auch auf einer Instanz ohne HABEN_NUR_OEFFENTLICHE_ZIELE */
describe("Ziele ohne eigenes Netz", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["127.0.0.1", "::1", "10.1.2.3", "192.168.1.1", "100.64.0.1", "fd12:3456::1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "2002:a00:1::", "169.254.1.2"])(
    "sperrt %s",
    async (host) => {
      expect(await zielAufloesen(host, false)).toEqual({ gesperrt: host, intern: true });
    },
  );

  it("lässt öffentliche Adressen zu", async () => {
    for (const host of ["93.184.216.34", "2001:4860:4860::8888"]) expect(await zielAufloesen(host, false)).toEqual({ adressen: [host] });
  });

  it("sperrt auch einen Namen, der nach innen auflöst, direkt und über den ausgehenden Proxy", async () => {
    const senden = () => fetchAnZiel("http://localhost:1/", { signal: AbortSignal.timeout(5_000), headers: {} }, false);
    await expect(senden()).rejects.toThrow("webhooks:intern");
    for (const name of ["HTTP_PROXY", "http_proxy"]) vi.stubEnv(name, "http://127.0.0.1:1");
    for (const name of ["NO_PROXY", "no_proxy"]) vi.stubEnv(name, "");
    await expect(senden()).rejects.toThrow("webhooks:intern");
  });
});
