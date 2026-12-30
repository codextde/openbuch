import { hasScope, type TokenScope } from "../../../lib/token-rechte.ts";
import type { Sicht } from "../../rechte/sicht.ts";

export * from "../../../lib/token-rechte.ts";

/**
 * Was ein Token sieht, wo Zeilen mehrerer Bereiche zusammenkommen (server/rechte/sicht.ts): die Menschen hinter Lohnbuchungen
 * und Fristen nur mit dem Recht dazu, und was allein dem Inhaber gehört, nie.
 */
export const sichtDesTokens =
  (scopes: readonly TokenScope[], lohn: "haben:lohn" | "lohn:lesen"): Sicht =>
  (was) =>
    was === "lohn" && hasScope(scopes, lohn);
