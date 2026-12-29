import { describe, expect, it } from "vitest";
import { istPortalPfad } from "../lib/portal-pfad.ts";
import { amPortalHost, istPortalApi, withPortalHeaders } from "./portal-headers.ts";

describe("Kopfzeilen des Kundenportals", () => {
  it("erzwingt für Seiten eine eigene CSP ohne Rahmen, Formulare und fremde Quellen, auch über eine gesetzte hinweg", () => {
    const { headers } = withPortalHeaders(
      new Response("<p>", { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy-report-only": "x", "cache-control": "public" } }),
      "abc",
    );
    const csp = headers.get("content-security-policy")!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self' 'nonce-abc'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toMatch(/https?:|\*/);
    expect(headers.has("content-security-policy-report-only")).toBe(false);
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("referrer-policy")).toBe("same-origin");
    expect(headers.get("cache-control")).toBe("private, no-store");
  });

  it("lässt Dateien ihre eigene CSP und nur die eigene Seite sie einbetten", () => {
    const { headers } = withPortalHeaders(
      new Response("", { headers: { "content-type": "application/pdf", "content-security-policy": "default-src 'none'" } }),
      "abc",
    );
    expect(headers.get("content-security-policy")).toBe("default-src 'none'");
    expect(headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });

  it("erkennt die Pfade des Portals in jeder Schreibweise und nichts Ähnliches", () => {
    for (const pfad of ["/k/abc", "/K/abc", "/api/k/abc/oeffnen", "/API/K/abc"]) expect(istPortalPfad(pfad), pfad).toBe(true);
    for (const pfad of ["/kontakte", "/kasse", "/api/konten/2026", "/api/kasse", "/"]) expect(istPortalPfad(pfad), pfad).toBe(false);
    expect(istPortalApi("/k/abc")).toBe(false);
  });

  it("gibt unter dem eigenen Host-Namen nur das Portal heraus", () => {
    for (const pfad of ["/k/abc", "/api/k/abc/datei/pdf", "/assets/a.js", "/favicon.svg"]) expect(amPortalHost(pfad), pfad).toBe(true);
    for (const pfad of [
      "/",
      "/login",
      "/setup",
      "/_serverFn/abc",
      "/api/auth/sign-in/email",
      "/api/v1/angebote",
      "/api/mcp",
      "/einladung/abc",
      "/unterschreiben/abc",
    ]) {
      expect(amPortalHost(pfad), pfad).toBe(false);
    }
  });
});
