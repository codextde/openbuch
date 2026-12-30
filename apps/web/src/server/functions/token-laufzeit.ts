import { createServerFn } from "@tanstack/react-start";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import { authMiddleware } from "../middleware.ts";
import { copyMcpToken, kopierenSchema, renewMcpToken, verlaengernSchema } from "../modules/mcp/index.ts";

/** Dasselbe Token länger gelten lassen */
export const renewMcpTokenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verlaengernSchema)
  .handler(async ({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "API-Tokens verlängerst du");
    return { expiresAt: await renewMcpToken(context.user.id, data) };
  });

/** Neues Token mit denselben Rechten; der Klartext kommt nur in dieser Antwort vor */
export const copyMcpTokenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kopierenSchema)
  .handler(async ({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "API-Tokens kopierst du");
    const { token, scopes } = await copyMcpToken(context.user.id, data);
    return { token, scopes };
  });
