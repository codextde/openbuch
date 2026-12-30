import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { auth } from "../auth.ts";
import { UserError } from "../errors.ts";
import { inZentrale } from "../firmen/kontext.ts";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import { authMiddleware } from "../middleware.ts";
import {
  adresseSchema,
  beantrageAdresse,
  beantrageZweitadresse,
  beendeSitzung,
  entferneZweitadresse,
  meineAdressen,
  meineSitzungen,
  meldeUeberallAb,
  vergissBrowser,
  verwirfAdresse,
} from "../modules/konto/index.ts";
import { ssoOnly } from "../sso-policy.ts";
import { dieserBrowser } from "../vertrauter-browser.ts";
import { db } from "../db/index.ts";

/*
 * Das eigene Konto, für jeden Zugang unabhängig von seinen Rechten („konto“ in rechte/funktionen.json). Jede Function hier
 * ändert nur den Zugang, der sie aufruft. Er gilt für alle Firmen, deshalb läuft alles in der Zentrale.
 */

async function sitzungsId(): Promise<string> {
  const current = await auth().api.getSession({ headers: getRequestHeaders(), query: { disableCookieCache: true, disableRefresh: true } });
  return current?.session.id ?? "";
}

export const getMeinKonto = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) =>
    inZentrale(async () => {
      const { id, email } = context.user;
      const headers = getRequestHeaders();
      return {
        sso: ssoOnly(),
        email,
        ...(await meineAdressen(id)),
        ...(await meineSitzungen(id, await sitzungsId())),
        hierVertraut: await dieserBrowser(db, headers, id),
      };
    }),
  );

export const requestEmailFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ email: adresseSchema, art: z.enum(["anmeldung", "zweite"]) }))
  .handler(async ({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "Deine Adressen änderst du");
    await inZentrale(() => ({ anmeldung: beantrageAdresse, zweite: beantrageZweitadresse })[data.art](context.user, data.email));
    return { ok: true };
  });

/** Offene Änderung der Anmeldeadresse verwerfen oder die zweite Adresse entfernen */
export const dropEmailFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.enum(["anmeldung", "zweite"]))
  .handler(async ({ data, context }) => {
    await inZentrale(() => ({ anmeldung: verwirfAdresse, zweite: entferneZweitadresse })[data](context.user.id));
    return { ok: true };
  });

export const endSessionFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(1).max(100), art: z.enum(["sitzung", "browser"]) }))
  .handler(async ({ data, context }) => {
    if (data.art === "browser" && !z.uuid().safeParse(data.id).success) throw new UserError("Diesen Browser gibt es nicht.");
    await inZentrale(() => ({ sitzung: beendeSitzung, browser: vergissBrowser })[data.art](context.user.id, data.id));
    return { ok: true };
  });

export const signOutEverywhereFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await inZentrale(() => meldeUeberallAb(context.user.id));
    return { ok: true };
  });
