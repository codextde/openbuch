import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { erratbar, haeufig } from "./passwort-liste.ts";
import { inDatenleck } from "./passwort-pruefung.ts";

describe("Bekannte und erratbare Passwörter", () => {
  it.each(["123456789012", "qwertzuiop123", "aaaaaaaaaaaaa", "abcabcabcabc", "Nordlicht2026!", "openbuch-1234", "987654321098"])(
    "lehnt %s als erratbar ab",
    (passwort) => {
      expect(erratbar(passwort, ["Max Muster", "nordlicht@example.de"])).toBe(true);
    },
  );
  it.each(["passwort1234", "PASSWORD12345", "administrator", "1q2w3e4r5t6y"])("kennt %s aus der Liste", (passwort) => {
    expect(haeufig(passwort)).toBe(true);
  });
  it.each(["sommer-regen-dach-lampe", "kanzlei-passwort-e2e", "vT9#kQ2!mZ7&xL4w", "max trinkt gern kakao"])("lässt %s zu", (passwort) => {
    expect(erratbar(passwort, ["Max Muster", "max@example.de"])).toBe(false);
    expect(haeufig(passwort)).toBe(false);
  });

  it("schickt an Have I Been Pwned nur fünf Zeichen der Prüfsumme und lässt bei einem Fehler zu", async () => {
    const hash = createHash("sha1").update("geheim").digest("hex").toUpperCase();
    const abruf = vi.fn(async () => new Response(`${hash.slice(5)}:12\r\n${"0".repeat(35)}:3`));
    expect(await inDatenleck("geheim", abruf as never)).toBe(true);
    expect(abruf.mock.calls[0]).toMatchObject([`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, { headers: { "Add-Padding": "true" } }]);
    // Aufgefüllte Zeilen haben die Anzahl 0
    expect(await inDatenleck("geheim", (async () => new Response(`${hash.slice(5)}:0`)) as never)).toBe(false);
    const stoerung = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await inDatenleck("geheim", (async () => new Response("", { status: 503 })) as never)).toBe(false);
    expect(stoerung).toHaveBeenCalledWith(expect.not.stringContaining("geheim"));
    stoerung.mockRestore();
  });
});
