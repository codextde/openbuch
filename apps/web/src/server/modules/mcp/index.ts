/*
 * Zugang für KI-Assistenten über MCP (#96): Endpunkt /api/mcp, API-Tokens, Protokoll der Werkzeugaufrufe und die
 * lesenden Werkzeuge. Lokale Clients mit API-Token, Connectors (claude.ai) per OAuth (oauth.ts). Dieselben Tokens melden
 * sich mit eigenen Rechten an der REST-API an (modules/api, #199); dort stehen auch die Werkzeuge für Entwürfe (#3885).
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { handleMcpRequest, rateLimited } from "./server.ts";
export { ladeStand } from "./stand.ts";
export {
  authenticateApp,
  authenticateBasicToken,
  authenticateMcp,
  createMcpToken,
  hasScope,
  listMcpTokens,
  mcpEnabled,
  McpError,
  mcpTokenInputSchema,
  revokeMcpToken,
  reactivateMcpToken,
  setMcpEnabled,
  tokenActor,
  QUELLEN_RECHTE,
  TOKEN_SCOPE_LABELS,
  TOKEN_SCOPES,
  type McpAccess,
  type TokenScope,
} from "./tokens.ts";
export { recentMcpCalls, recordMcpCall } from "./aufrufe.ts";
export { sichtDesTokens } from "./rechte.ts";
export { assistantName, assistantReference, createdByAssistant } from "./entwurf-herkunft.ts";
export { alleKontenAbrufen, BANKABRUF_TOOLS, kontenAbrufbar } from "./bankabruf.ts";
export { MCP_TOOLS } from "./tools.ts";
export { limitSchema, offsetSchema } from "./seite.ts";
export { euro, link, type McpTool, type McpWriteTool, tool, writeTool, type WriteToolContext } from "./werkzeug.ts";
export {
  checkAuthorizeRequest,
  decideAuthorization,
  handleMetadata,
  handlePreflight,
  handleRegister,
  handleRevoke,
  handleToken,
  oauthAvailable,
  resetOAuthStateForTests,
  type AuthorizeParams,
  type ConsentOwner,
} from "./oauth.ts";
export {
  authorizationServerMetadata,
  OAUTH_EXTRA_SCOPES,
  protectedResourceMetadata,
  protectedResourceMetadataUrl,
  type OAuthExtraScope,
  baseUrl,
} from "./oauth-metadaten.ts";
export {
  appAnfrage,
  appFreigabeSchema,
  appSchema,
  createOAuthApp,
  deleteOAuthApp,
  listOAuthApps,
  setAppsSelbstAnmelden,
  type AppFreigabe,
} from "./oauth-apps.ts";
export { limited } from "./oauth-rate-limit.ts";
export { type AppZugang } from "./openbuch-app-zugang.ts";
export { darfVerbinden, entscheideAppAnfrage, pruefeAppAnfrage, type Zustimmender } from "./openbuch-app-verbinden.ts";
export { copyMcpToken, kopierenSchema, renewMcpToken, verlaengernSchema } from "./token-laufzeit.ts";
