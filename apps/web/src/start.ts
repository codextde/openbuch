import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { feldfehlerAdapter } from "./lib/feldfehler.ts";
import { istPortalPfad } from "./lib/portal-pfad.ts";
import { ssoFetch } from "./lib/sso-erneuerung.ts";
import { teilUploadMiddleware } from "./lib/teil-upload.ts";
import { firmenFetch } from "./openbuch/firmen/pfad.ts";
import { bodyLimitMiddleware } from "./server/body-limit.ts";
import { env } from "./server/env.ts";
import { csrfOptions } from "./server/csrf.ts";
import { pdfFehlerMiddleware } from "./server/pdf-fehler.ts";
import { portalHostMiddleware, withPortalHeaders } from "./server/portal-headers.ts";
import { withCacheControl, withContentSecurityPolicy, withPermissionsPolicy, withRobotsTag } from "./server/security-headers.ts";

/** Läuft für jede Anfrage, Seiten wie API */
const securityHeaders = createMiddleware().server(async ({ next, request }) => {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const result = await next({ context: { nonce } });
  const { pathname } = new URL(request.url);
  if (istPortalPfad(pathname)) return { ...result, response: withRobotsTag(withPortalHeaders(result.response, nonce)) };
  const response = withContentSecurityPolicy(result.response, pathname, nonce, env().HABEN_CSP === "enforce");
  return { ...result, response: withRobotsTag(withCacheControl(withPermissionsPolicy(response))) };
});

export const startInstance = createStart(() => ({
  requestMiddleware: [bodyLimitMiddleware, createCsrfMiddleware(csrfOptions), securityHeaders, portalHostMiddleware, pdfFehlerMiddleware],
  // Vor jeder Server Function: große Dateien in Teilen statt in einer Anfrage (#1301)
  functionMiddleware: [teilUploadMiddleware],
  serializationAdapters: [feldfehlerAdapter],
  serverFns: { fetch: firmenFetch(ssoFetch) },
}));
