import { describe, expect, it, vi } from "vitest";

const adressen = vi.hoisted(() => ({ liste: [] as string[] }));
vi.mock("node:dns/promises", () => ({
  lookup: async () => {
    if (adressen.liste.length === 0) throw new Error("ENOTFOUND");
    return adressen.liste.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  },
}));
const { fintsAdresseErlaubt, fintsAdressePruefen, fintsHost } = await import("./fints-adresse.ts");

const pruefen = (adresse: string, dns: string[] = ["93.184.215.14"], lokaleTestbank = false) => {
  adressen.liste = dns;
  return fintsAdressePruefen(adresse, lokaleTestbank);
};

describe("Adresse der Bank für FinTS", () => {
  it("nimmt nur https und keine Zugangsdaten in der Adresse", () => {
    for (const adresse of ["http://localhost:3001", "http://127.0.0.1", "http://bank.example", "ftp://bank.example", "https://a:b@bank.example", "bank"])
      expect(fintsAdresseErlaubt(adresse, false), adresse).toBe(false);
    expect(fintsAdresseErlaubt("https://fints.bank.example/cgi", false)).toBe(true);
  });

  it("lässt http zum eigenen Rechner nur für die nachgebaute Bank der Tests zu", async () => {
    await expect(pruefen("http://127.0.0.1:4711", [], true)).resolves.toBeUndefined();
    await expect(pruefen("http://127.0.0.1:4711", [], false)).rejects.toThrow("beginnt mit https://");
    await expect(pruefen("http://bank.example", [], true)).rejects.toThrow("beginnt mit https://");
  });

  it("lehnt Ziele im internen Netz ab, auch wenn erst der Name dorthin führt", async () => {
    for (const host of ["localhost", "127.0.0.1", "10.0.0.5", "172.16.3.4", "192.168.1.1", "169.254.169.254", "[::1]", "[fd00::1]", "[fe80::1]"])
      await expect(pruefen(`https://${host}/fints`), host).rejects.toThrow("nicht öffentlich erreichbar");
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "fe80::1", "fc00::2"])
      await expect(pruefen("https://fints.bank.example", ["93.184.215.14", ip]), ip).rejects.toThrow("nicht öffentlich erreichbar");
    // Gleiche Meldung wie bei einem internen Ziel: Sie verrät nicht, welche Namen es gibt
    await expect(pruefen("https://fints.bank.example", [])).rejects.toThrow("nicht öffentlich erreichbar");
    await expect(pruefen("https://fints.bank.example/cgi")).resolves.toBeUndefined();
  });

  it("nennt den Server, an den die PIN geht: den aus den Bankparametern, wenn die Bank einen nennt", () => {
    expect(fintsHost("https://fints.bank.example/cgi")).toBe("fints.bank.example");
    expect(fintsHost("https://fints.bank.example/cgi", { bpd: { url: "https://anders.example:8443/x" } } as never)).toBe("anders.example:8443");
  });
});
