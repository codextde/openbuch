import { createServerFn } from "@tanstack/react-start";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import { authMiddleware } from "../middleware.ts";
import { postfachAngabenSchema, postfachClientSchema, savePostfachAngaben, startePostfach, trennePostfach } from "../modules/mail/index.ts";

/* „Mit Google verbinden“ und „Mit Microsoft verbinden“ in der Karte E-Mail-Versand; die Rückleitung liegt in routes/api/mail/callback.ts */

export const connectPostfach = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(postfachClientSchema)
  .handler(async ({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "Den E-Mail-Zugang änderst du");
    return startePostfach(context.user.id, data);
  });

export const disconnectPostfach = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(({ context }) => trennePostfach(context.user.id));

/** Absender und Erinnerungen am verbundenen Postfach */
export const savePostfach = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(postfachAngabenSchema)
  .handler(async ({ data, context }) => {
    await savePostfachAngaben(context.user.id, data);
    return { ok: true };
  });
