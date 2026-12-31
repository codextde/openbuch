import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { linksZurueckziehen } from "../firmen/eigener-zugang.ts";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import { authMiddleware } from "../middleware.ts";
import { einladungSchema, ladeEin, postBereit } from "../modules/konto/index.ts";
import { getEmployee } from "../modules/lohn/index.ts";
import {
  EINLADUNG_GUELTIG_STUNDEN,
  einladungErsetzt,
  endeSchema,
  mitarbeiterZugangStand,
  setzeEnde,
  trenneMitarbeiter,
  verbindeMitarbeiter,
  verbindungSchema,
} from "../modules/zugang/index.ts";
import { ssoOnly } from "../sso-policy.ts";
import { today } from "../today.ts";

/* Karte „Meine Unterlagen“ am Mitarbeiter: wer sein Lohnbüro von außen sieht. Die eigene Seite liest functions/meine-unterlagen.ts */

export const getMitarbeiterZugang = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data }) => ({
    ...(await mitarbeiterZugangStand(data)),
    post: await postBereit(),
    sso: ssoOnly(),
    gueltigStunden: EINLADUNG_GUELTIG_STUNDEN,
    heute: today(),
  }));

export const inviteMitarbeiterFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(einladungSchema.pick({ email: true, nachricht: true }).extend(endeSchema.shape))
  .handler(async ({ data: { employeeId, bis, email, nachricht }, context }) => {
    requireFreshLogin(context.user.signedInAt, "Einladungen erzeugst du");
    if (!(await getEmployee(employeeId))) throw new UserError("Den Mitarbeiter gibt es nicht mehr.");
    const ersetzt = await einladungErsetzt(employeeId);
    // Ohne Namen: Die Liste der Einladungen sieht auch, wer den Lohn nicht sieht
    return ladeEin(context.user.id, { role: "mitarbeiter", rechte: {}, label: "Meine Unterlagen", email, nachricht, ersetzt }, { employeeId, bis });
  });

export const linkMitarbeiterFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verbindungSchema)
  .handler(async ({ data, context }) => {
    requireFreshLogin(context.user.signedInAt, "Einen Zugang verbindest du");
    await verbindeMitarbeiter(context.user.id, data);
    await linksZurueckziehen(context.user.id, data.userId);
    return { ok: true };
  });

export const setMitarbeiterEndeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(endeSchema)
  .handler(async ({ data, context }) => {
    await setzeEnde(context.user.id, data);
    return { ok: true };
  });

export const unlinkMitarbeiterFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await trenneMitarbeiter(context.user.id, data);
    return { ok: true };
  });
