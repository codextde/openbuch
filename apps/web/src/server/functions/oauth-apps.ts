import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import { authMiddleware } from "../middleware.ts";
import { appSchema, createOAuthApp, deleteOAuthApp, setAppsSelbstAnmelden } from "../modules/mcp/index.ts";

/* Einstellungen → KI-Assistenten und API: Apps, die sich per OAuth verbinden; die Liste kommt mit getMcpSettings */

/** Neue App; das Client-Secret kommt nur in dieser Antwort vor */
export const createOAuthAppFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(appSchema)
  .handler(({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "Apps trägst du");
    return createOAuthApp(context.user.id, data);
  });

export const deleteOAuthAppFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await deleteOAuthApp(context.user.id, data.id);
    return { ok: true };
  });

export const setAppsSelbstAnmeldenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ erlaubt: z.boolean() }))
  .handler(async ({ data, context }) => {
    if (data.erlaubt) requireFreshLogin(context.user.signedInAt, "Die Anmeldung von Apps erlaubst du");
    await setAppsSelbstAnmelden(context.user.id, data.erlaubt);
    return { ok: true };
  });
