import { env } from "../../env.ts";
import { firmenPfad } from "../../firmen/kontext.ts";
import { APP_RECHTE } from "./oauth-apps.ts";
import { AUTH_METHODS } from "./oauth-clients.ts";
import type { TokenScope } from "./rechte.ts";

/* Metadaten des OAuth-Wegs (RFC 8414, RFC 9728) und die Rechte, die ein KI-Assistent bekommen kann */

export const OAUTH_SCOPE = "haben:lesen";
/** Rechte, die der Inhaber beim Verbinden dazu geben kann; ohne sein Häkchen bekommt sie kein Client, auch wenn er danach fragt */
export const OAUTH_EXTRA_SCOPES = [
  "haben:entwuerfe",
  "haben:bankabruf",
  "haben:kontakte",
  "haben:artikel",
  "haben:auftraege",
  "haben:belege",
  "haben:lohn",
] as const satisfies readonly TokenScope[];
export type OAuthExtraScope = (typeof OAUTH_EXTRA_SCOPES)[number];
export const SCOPES_SUPPORTED: readonly TokenScope[] = [OAUTH_SCOPE, ...OAUTH_EXTRA_SCOPES];

const origin = () => new URL(env().BETTER_AUTH_URL).origin;
/**
 * Mit mehreren Firmen hat jede ihre eigene Adresse, also auch ihren eigenen Aussteller und ihre eigene Ressource. Es zählt die Adresse der
 * Anfrage: Die erste Firma antwortet mit und ohne Anfang, und ein Client lehnt eine Ressource ab, die anders heißt als die gerufene.
 */
export const baseUrl = () => origin() + firmenPfad();
export const mcpResourceUrl = () => `${baseUrl()}/api/mcp`;
/** RFC 9728, 3.1: Der Pfad der Ressource steht hinter dem festen Teil */
export const protectedResourceMetadataUrl = (pfad = "") => `${origin()}/.well-known/oauth-protected-resource${firmenPfad()}${pfad}`;

/** RFC 9728: wer /api/mcp oder /api/v1 schützt und welche Rechte es dort gibt */
export function protectedResourceMetadata(pfad: "api/mcp" | "api/v1" = "api/mcp") {
  return {
    resource: `${baseUrl()}/${pfad}`,
    authorization_servers: [baseUrl()],
    scopes_supported: pfad === "api/mcp" ? SCOPES_SUPPORTED : APP_RECHTE,
    bearer_methods_supported: ["header"],
    resource_name: "Haben",
  };
}

/** RFC 8414; die Zustimmung ist eine Seite in Haben, die übrigen Endpunkte liegen unter /api/oauth */
export function authorizationServerMetadata() {
  const base = baseUrl();
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/autorisieren`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    revocation_endpoint: `${base}/api/oauth/revoke`,
    // Nur die des KI-Assistenten: Ein Connector verlangt, was hier steht. Die der REST-API nennt deren Ressource
    scopes_supported: SCOPES_SUPPORTED,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [...AUTH_METHODS],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  };
}
