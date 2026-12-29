import { describe, expect, it } from "vitest";
import { istPortalHost } from "./portal-host.ts";

describe("Eigener Host-Name des Kundenportals", () => {
  const app = new URL("https://buch.example.de");
  const portal = new URL("https://kunden.example.de");

  it("erkennt ihn mit Port, Punkt am Ende und in jeder Schreibweise", () => {
    for (const host of [
      "kunden.example.de",
      "KUNDEN.example.de",
      "kunden.example.de:443",
      "kunden.example.de:8443",
      "kunden.example.de.",
      "kunden.example.de.:443",
      " kunden.example.de ",
    ])
      expect(istPortalHost(host, portal, app), host).toBe(true);
    for (const host of ["", "buch.example.de", "buch.example.de:443", "xkunden.example.de", "kunden.example.de.evil.example", "example.de"])
      expect(istPortalHost(host, portal, app), host).toBe(false);
  });

  it("sperrt die App nicht aus, wenn beide denselben Namen haben", () => {
    expect(istPortalHost("buch.example.de", app, app)).toBe(false);
    const daneben = new URL("https://buch.example.de:8443");
    expect(istPortalHost("buch.example.de", daneben, app)).toBe(false);
    expect(istPortalHost("buch.example.de:443", daneben, app)).toBe(false);
    expect(istPortalHost("buch.example.de.:8443", daneben, app)).toBe(true);
  });
});
