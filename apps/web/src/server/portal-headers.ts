import { createMiddleware } from "@tanstack/react-start";
import { istPortalPfad } from "../lib/portal-pfad.ts";

/*
 * Schutz der öffentlichen Seiten des Kundenportals (/k/…, /api/k/…), strenger als der der App und immer erzwungen: kein Rahmen,
 * keine fremden Quellen, keine Gerätefunktionen. Der Referrer bleibt auf der eigenen Seite, denn die Adresse enthält das Token.
 */

/** Schnittstelle des Portals: prüft die Herkunft selbst (kundenportal/anfrage.ts), weil das Portal eine eigene Adresse haben kann */
export const istPortalApi = (pathname: string) => /^\/api\/k\//i.test(pathname);

/** Was ein eigener Host-Name des Portals außer ihm ausliefert: Dateien der Seite und die Meldungen der Zahlungsdienstleister */
const AUCH_AM_PORTAL = /^\/(assets\/|fonts\/|api\/eingang\/zahlung\/|favicon\.svg$|apple-touch-icon\.png$|manifest\.webmanifest$)/i;

const policy = (nonce: string) =>
  [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

export function withPortalHeaders(response: Response, nonce: string): Response {
  const copy = new Response(response.body, response);
  const html = (copy.headers.get("content-type") ?? "").startsWith("text/html");
  if (html) {
    copy.headers.set("Content-Security-Policy", policy(nonce));
    copy.headers.delete("Content-Security-Policy-Report-Only");
    copy.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=()");
  }
  copy.headers.set("X-Frame-Options", html ? "DENY" : "SAMEORIGIN");
  copy.headers.set("Referrer-Policy", "same-origin");
  copy.headers.set("X-Content-Type-Options", "nosniff");
  copy.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  copy.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  copy.headers.set("Cache-Control", "private, no-store");
  return copy;
}

/** Unter dem eigenen Host-Namen des Portals gibt es nur das Portal, nicht die Anmeldung und nicht die App */
export const amPortalHost = (pathname: string) => istPortalPfad(pathname) || AUCH_AM_PORTAL.test(pathname);

export const portalHostMiddleware = createMiddleware().server(async ({ request, pathname, next }) => {
  if (amPortalHost(pathname)) return next();
  const { portalHost } = await import("./portal-host.ts");
  const host = request.headers.get("host");
  return host && host.toLowerCase() === (await portalHost()) ? new Response("Nicht gefunden", { status: 404 }) : next();
});
